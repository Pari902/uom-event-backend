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

router.get('/users', adminController.getAllUsers);
router.post('/users', adminController.createUser);
router.put('/users/:id', adminController.updateUser);
router.delete('/users/:id', adminController.deleteUser);
router.put('/users/:id/status', adminController.toggleUserStatus);
router.put('/users/:id/reset-password', adminController.resetUserPassword);
router.get('/overview-analytics', adminController.getOverviewAnalytics);
router.get('/reports', adminController.getReportData);

module.exports = router;
