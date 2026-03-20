const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const db = require('../config/db');
const authMiddleware = require('../middleware/auth');

const JWT_SECRET = process.env.JWT_SECRET || 'littlebabli_secret';

// Register
router.post('/register', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters.' });
    }

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) {
      return res.status(400).json({ error: 'Username already taken.' });
    }

    const hashedPassword = await bcrypt.hash(password, 12);
    const id = uuidv4();
    db.prepare('INSERT INTO users (id, username, password) VALUES (?, ?, ?)').run(id, username, hashedPassword);

    const token = jwt.sign({ userId: id }, JWT_SECRET, { expiresIn: '2h' });
    res.status(201).json({ token, user: { id, username } });
  } catch (err) {
    console.error('Register error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Login
router.post('/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
    if (!user) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const validPassword = await bcrypt.compare(password, user.password);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }

    const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: '2h' });
    res.json({ token, user: { id: user.id, username: user.username }, hasPin: !!user.pin });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Set PIN
router.put('/set-pin', authMiddleware, async (req, res) => {
  try {
    const { pin } = req.body;
    if (!pin || pin.length !== 4 || !/^\d{4}$/.test(pin)) {
      return res.status(400).json({ error: 'PIN must be exactly 4 digits.' });
    }

    const hashedPin = await bcrypt.hash(pin, 10);
    db.prepare('UPDATE users SET pin = ? WHERE id = ?').run(hashedPin, req.userId);
    res.json({ message: 'PIN set successfully.' });
  } catch (err) {
    console.error('Set PIN error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Verify PIN
router.post('/verify-pin', authMiddleware, async (req, res) => {
  try {
    const { pin } = req.body;
    const user = db.prepare('SELECT pin FROM users WHERE id = ?').get(req.userId);

    if (!user.pin) {
      return res.json({ verified: true, message: 'No PIN set.' });
    }

    const valid = await bcrypt.compare(pin, user.pin);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid PIN.' });
    }

    res.json({ verified: true });
  } catch (err) {
    console.error('Verify PIN error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Remove PIN
router.delete('/remove-pin', authMiddleware, (req, res) => {
  try {
    db.prepare('UPDATE users SET pin = NULL WHERE id = ?').run(req.userId);
    res.json({ message: 'PIN removed successfully.' });
  } catch (err) {
    console.error('Remove PIN error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

// Check if user has PIN
router.get('/has-pin', authMiddleware, (req, res) => {
  try {
    const user = db.prepare('SELECT pin FROM users WHERE id = ?').get(req.userId);
    res.json({ hasPin: !!user.pin });
  } catch (err) {
    res.status(500).json({ error: 'Server error.' });
  }
});

// Change password
router.put('/change-password', authMiddleware, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Both current and new passwords are required.' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const user = db.prepare('SELECT password FROM users WHERE id = ?').get(req.userId);
    const valid = await bcrypt.compare(currentPassword, user.password);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 12);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashedPassword, req.userId);
    res.json({ message: 'Password changed successfully.' });
  } catch (err) {
    console.error('Change password error:', err);
    res.status(500).json({ error: 'Server error.' });
  }
});

module.exports = router;
