const express = require('express');
const router = express.Router();
const { protect, restrictTo } = require('../middleware/authMiddleware');
const adminController = require('../controllers/adminController');

// All admin routes are protected and restricted to Admin user type
router.use(protect);
router.use(restrictTo('Admin'));

router.get('/organizers/pending', adminController.getPendingOrganizers);
router.put('/organizers/approve/:id', adminController.approveOrganizer);
router.put('/organizers/reject/:id', adminController.rejectOrganizer);

module.exports = router;
