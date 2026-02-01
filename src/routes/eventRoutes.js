const express = require('express');
const {
  getAllEvents,
  getEventById,
  createEvent,
  getMyEvents
} = require('../controllers/eventController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

// Public routes
router.get('/', getAllEvents);
router.get('/:id', getEventById);

// Protected routes - Organizer only
router.get('/my-events', protect, restrictTo('Organizer'), getMyEvents);
router.post('/', protect, restrictTo('Organizer'), createEvent);

module.exports = router;