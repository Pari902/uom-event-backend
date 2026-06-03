const express = require('express');
const {
  getAllEvents,
  getEventById,
  createEvent,
  getMyEvents,
  getFaculties,
  getDepartments,
  getVenues,
  updateEvent,
  deleteVenue,
  updateVenue,
  createVenue,
  blockVenueDates,
  unblockVenueDates
} = require('../controllers/eventController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

// Public routes
router.get('/', getAllEvents);
router.get('/faculties', getFaculties);
router.get('/departments', getDepartments);
router.get('/venues', getVenues);
router.get('/my-events', protect, restrictTo('Organizer'), getMyEvents);
router.get('/:id', getEventById);

// Protected routes - Organizer only
router.post('/', protect, restrictTo('Organizer'), createEvent);
router.put('/:id', protect, restrictTo('Organizer'), updateEvent);

// Protected routes - Venue Manager
router.post('/venues', protect, restrictTo('VenueManager'), createVenue);
router.delete('/venues/:id', protect, restrictTo('VenueManager'), deleteVenue);
router.put('/venues/:id', protect, restrictTo('VenueManager'), updateVenue);
router.post('/venues/:id/block', protect, restrictTo('VenueManager'), blockVenueDates);
router.post('/venues/:id/unblock', protect, restrictTo('VenueManager'), unblockVenueDates);

module.exports = router;