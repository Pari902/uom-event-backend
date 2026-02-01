const express = require('express');
const {
  registerFreeEvent,
  registerPaidEvent,
  getMyRegistrations,
  getPendingPayments,
  approvePayment,
  rejectPayment,
  reuploadBankSlip
} = require('../controllers/registrationController');
const { protect, restrictTo } = require('../middleware/authMiddleware');
const { upload } = require('../middleware/uploadMiddleware');

const router = express.Router();

// Student routes
router.post('/free', protect, restrictTo('Student'), registerFreeEvent);
router.post('/paid', protect, restrictTo('Student'), upload.single('bankSlip'), registerPaidEvent);
router.get('/my-registrations', protect, restrictTo('Student'), getMyRegistrations);
router.put('/reupload/:registrationId', protect, restrictTo('Student'), upload.single('bankSlip'), reuploadBankSlip);

// Organizer routes
router.get('/pending-payments', protect, restrictTo('Organizer'), getPendingPayments);
router.put('/approve/:paymentId', protect, restrictTo('Organizer'), approvePayment);
router.put('/reject/:paymentId', protect, restrictTo('Organizer'), rejectPayment);

module.exports = router;