const express = require('express');
const {
  getPendingApprovals,
  approveEvent,
  rejectEvent,
  getEventApprovalStatus,
  checkVenueAvailability
} = require('../controllers/approvalController');
const { protect, restrictTo } = require('../middleware/authMiddleware');

const router = express.Router();

router.get('/pending', protect, restrictTo('VenueManager', 'Treasurer', 'Dean', 'ViceChancellor'), getPendingApprovals);
router.put('/approve/:approvalId', protect, restrictTo('VenueManager', 'Treasurer', 'Dean', 'ViceChancellor'), approveEvent);
router.put('/reject/:approvalId', protect, restrictTo('VenueManager', 'Treasurer', 'Dean', 'ViceChancellor'), rejectEvent);
router.get('/event/:eventId', getEventApprovalStatus);
router.get('/check-availability/:eventId', protect, restrictTo('VenueManager'), checkVenueAvailability);

module.exports = router;