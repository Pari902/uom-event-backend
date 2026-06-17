const express = require('express');
const {
  markAttendance,
  getEventAttendanceStats,
  getStudentAttendanceHistory,
  getOrganizerAnalytics
} = require('../controllers/attendanceController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

router.post('/check-in', protect, restrictTo('Organizer'), markAttendance);
router.get('/stats/:eventId', protect, restrictTo('Organizer'), getEventAttendanceStats);
router.get('/organizer-analytics', protect, restrictTo('Organizer'), getOrganizerAnalytics);
router.get('/my-history', protect, restrictTo('Student'), getStudentAttendanceHistory);

module.exports = router;
