const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

// Multer config for images and voice notes
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(__dirname, '..', 'uploads'));
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|webp|mp3|wav|ogg|webm|m4a/;
    const ext = allowed.test(path.extname(file.originalname).toLowerCase());
    const mime = allowed.test(file.mimetype.split('/')[1]) || file.mimetype.startsWith('audio/') || file.mimetype.startsWith('image/');
    if (ext || mime) {
      cb(null, true);
    } else {
      cb(new Error('Only image and audio files are allowed.'));
    }
  }
});

// Apply auth to all routes
router.use(authMiddleware);

// Get monthly mood data
router.get('/moods/monthly', (req, res) => {
  try {
    const { year, month } = req.query;
    const y = parseInt(year) || new Date().getFullYear();
    const m = parseInt(month) || new Date().getMonth() + 1;
    const startDate = `${y}-${String(m).padStart(2, '0')}-01`;
    const endDate = `${y}-${String(m + 1 > 12 ? 1 : m + 1).padStart(2, '0')}-01`;

    const moods = db.prepare(`
      SELECT mood, COUNT(*) as count, strftime('%d', createdAt) as day
      FROM notes
      WHERE userId = ? AND mood IS NOT NULL AND createdAt >= ? AND createdAt < ?
      GROUP BY mood
    `).all(req.userId, startDate, endDate);

    const daily = db.prepare(`
      SELECT strftime('%d', createdAt) as day, mood
      FROM notes
      WHERE userId = ? AND mood IS NOT NULL AND createdAt >= ? AND createdAt < ?
      ORDER BY createdAt
    `).all(req.userId, startDate, endDate);

    res.json({ moods, daily });
  } catch (err) {
    console.error('Mood error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Get all notes with search, sort, filter
router.get('/', (req, res) => {
  try {
    const { search, sort, category, tag, date } = req.query;
    let query = 'SELECT * FROM notes WHERE userId = ?';
    const params = [req.userId];

    if (search) {
      query += ' AND (title LIKE ? OR content LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    if (category && category !== 'All') {
      query += ' AND category = ?';
      params.push(category);
    }

    if (date) {
      query += ' AND date(createdAt) = date(?)';
      params.push(date);
    }

    if (tag) {
      query += ' AND id IN (SELECT noteId FROM note_tags WHERE tag = ?)';
      params.push(tag);
    }

    // Handle archived/pinned
    if (req.query.archived === 'true') {
      query += ' AND isArchived = 1';
    } else {
      query += ' AND isArchived = 0';
    }

    // Sort: Pinned first, then by preference
    let sortByQuery = 'isPinned DESC, ';
    if (sort === 'title') {
      sortByQuery += 'title ASC';
    } else if (sort === 'oldest') {
      sortByQuery += 'createdAt ASC';
    } else {
      sortByQuery += 'createdAt DESC';
    }
    query += ' ORDER BY ' + sortByQuery;

    const notes = db.prepare(query).all(...params);

    // Attach tags and images to each note
    const getTagsStmt = db.prepare('SELECT tag FROM note_tags WHERE noteId = ?');
    const getImagesStmt = db.prepare('SELECT id, filename, originalName FROM note_images WHERE noteId = ?');

    const enrichedNotes = notes.map(note => ({
      ...note,
      tags: getTagsStmt.all(note.id).map(t => t.tag),
      images: getImagesStmt.all(note.id)
    }));

    res.json(enrichedNotes);
  } catch (err) {
    console.error('Get notes error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Get single note
router.get('/:id', (req, res) => {
  try {
    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND userId = ?').get(req.params.id, req.userId);
    if (!note) {
      return res.status(404).json({ error: 'Note not found.' });
    }

    note.tags = db.prepare('SELECT tag FROM note_tags WHERE noteId = ?').all(note.id).map(t => t.tag);
    note.images = db.prepare('SELECT id, filename, originalName FROM note_images WHERE noteId = ?').all(note.id);

    res.json(note);
  } catch (err) {
    console.error('Get note error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Create note
router.post('/', upload.fields([
  { name: 'images', maxCount: 10 },
  { name: 'voiceNote', maxCount: 1 }
]), (req, res) => {
  try {
    const { title, content, mood, category, tags, createdAt, isPinned, isArchived, isLocked, lockPassword } = req.body;
    const id = uuidv4();
    const voiceFile = req.files && req.files.voiceNote ? req.files.voiceNote[0].filename : null;
    const noteDate = createdAt || new Date().toISOString();

    db.prepare(`
      INSERT INTO notes (id, userId, title, content, mood, category, voiceNote, isPinned, isArchived, isLocked, lockPassword, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, req.userId, title || '', content || '', mood || null, category || 'Daily', voiceFile,
      isPinned ? 1 : 0, isArchived ? 1 : 0, isLocked ? 1 : 0, lockPassword || null,
      noteDate, new Date().toISOString()
    );

    // Insert tags
    if (tags) {
      const tagList = typeof tags === 'string' ? JSON.parse(tags) : tags;
      const insertTag = db.prepare('INSERT INTO note_tags (noteId, tag) VALUES (?, ?)');
      tagList.forEach(tag => insertTag.run(id, tag.trim()));
    }

    // Insert images
    if (req.files && req.files.images) {
      const insertImage = db.prepare('INSERT INTO note_images (id, noteId, filename, originalName) VALUES (?, ?, ?, ?)');
      req.files.images.forEach(file => {
        insertImage.run(uuidv4(), id, file.filename, file.originalname);
      });
    }

    const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
    note.tags = db.prepare('SELECT tag FROM note_tags WHERE noteId = ?').all(id).map(t => t.tag);
    note.images = db.prepare('SELECT id, filename, originalName FROM note_images WHERE noteId = ?').all(id);

    res.status(201).json(note);
  } catch (err) {
    console.error('Create note error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Update note
router.put('/:id', upload.fields([
  { name: 'images', maxCount: 10 },
  { name: 'voiceNote', maxCount: 1 }
]), (req, res) => {
  try {
    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND userId = ?').get(req.params.id, req.userId);
    if (!note) {
      return res.status(404).json({ error: 'Note not found.' });
    }

    const { title, content, mood, category, tags, removeImages, isPinned, isArchived, isLocked, lockPassword } = req.body;
    const voiceFile = req.files && req.files.voiceNote ? req.files.voiceNote[0].filename : note.voiceNote;

    db.prepare(`
      UPDATE notes SET title = ?, content = ?, mood = ?, category = ?, voiceNote = ?, isPinned = ?, isArchived = ?, isLocked = ?, lockPassword = ?, updatedAt = ?
      WHERE id = ? AND userId = ?
    `).run(
      title !== undefined ? title : note.title,
      content !== undefined ? content : note.content,
      mood !== undefined ? mood : note.mood,
      category !== undefined ? category : note.category,
      voiceFile,
      isPinned !== undefined ? (isPinned ? 1 : 0) : note.isPinned,
      isArchived !== undefined ? (isArchived ? 1 : 0) : note.isArchived,
      isLocked !== undefined ? (isLocked ? 1 : 0) : note.isLocked,
      lockPassword !== undefined ? lockPassword : note.lockPassword,
      new Date().toISOString(),
      req.params.id,
      req.userId
    );

    // Update tags
    if (tags !== undefined) {
      db.prepare('DELETE FROM note_tags WHERE noteId = ?').run(req.params.id);
      const tagList = typeof tags === 'string' ? JSON.parse(tags) : tags;
      const insertTag = db.prepare('INSERT INTO note_tags (noteId, tag) VALUES (?, ?)');
      tagList.forEach(tag => {
        if (tag.trim()) insertTag.run(req.params.id, tag.trim());
      });
    }

    // Remove specific images
    if (removeImages) {
      const removeList = typeof removeImages === 'string' ? JSON.parse(removeImages) : removeImages;
      const deleteImage = db.prepare('DELETE FROM note_images WHERE id = ? AND noteId = ?');
      removeList.forEach(imgId => deleteImage.run(imgId, req.params.id));
    }

    // Add new images
    if (req.files && req.files.images) {
      const insertImage = db.prepare('INSERT INTO note_images (id, noteId, filename, originalName) VALUES (?, ?, ?, ?)');
      req.files.images.forEach(file => {
        insertImage.run(uuidv4(), req.params.id, file.filename, file.originalname);
      });
    }

    const updated = db.prepare('SELECT * FROM notes WHERE id = ?').get(req.params.id);
    updated.tags = db.prepare('SELECT tag FROM note_tags WHERE noteId = ?').all(req.params.id).map(t => t.tag);
    updated.images = db.prepare('SELECT id, filename, originalName FROM note_images WHERE noteId = ?').all(req.params.id);

    res.json(updated);
  } catch (err) {
    console.error('Update note error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Delete note
router.delete('/:id', (req, res) => {
  try {
    const note = db.prepare('SELECT * FROM notes WHERE id = ? AND userId = ?').get(req.params.id, req.userId);
    if (!note) {
      return res.status(404).json({ error: 'Note not found.' });
    }

    db.prepare('DELETE FROM notes WHERE id = ? AND userId = ?').run(req.params.id, req.userId);
    res.json({ message: 'Note deleted successfully.' });
  } catch (err) {
    console.error('Delete note error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Get all tags for user
router.get('/meta/tags', (req, res) => {
  try {
    const tags = db.prepare(`
      SELECT DISTINCT nt.tag, COUNT(*) as count
      FROM note_tags nt
      JOIN notes n ON nt.noteId = n.id
      WHERE n.userId = ?
      GROUP BY nt.tag
      ORDER BY count DESC
    `).all(req.userId);
    res.json(tags);
  } catch (err) {
    console.error('Get tags error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

module.exports = router;
