const pool = require('../config/db');
const crypto = require('crypto');

// Helper: Create QR code record
const createQRCode = async (registrationId, eventDate) => {
  const qrData = crypto.randomUUID() + '-' + registrationId;

  await pool.query(
    `INSERT INTO QRCode (registration_id, qr_code_data, expiry_date)
     VALUES ($1, $2, $3)`,
    [registrationId, qrData, eventDate]
  );

  return qrData;
};

// @desc    Register for FREE event
// @route   POST /api/registrations/free
// @access  Private (Student only)
const registerFreeEvent = async (req, res) => {
  try {
    const { eventId } = req.body;

    if (!eventId) {
      return res.status(400).json({ success: false, message: 'Event ID is required' });
    }

    // Get student_id
    const studentResult = await pool.query(
      'SELECT student_id FROM Student WHERE user_id = $1',
      [req.user.user_id]
    );

    if (studentResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'User is not a student' });
    }

    const studentId = studentResult.rows[0].student_id;

    // Check event exists and is approved
    const eventResult = await pool.query(
      'SELECT * FROM Event WHERE event_id = $1 AND status = $2',
      [eventId, 'Approved']
    );

    if (eventResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found or not available' });
    }

    const event = eventResult.rows[0];

    // Check event is free
    if (event.event_type !== 'Free') {
      return res.status(400).json({ success: false, message: 'This is a paid event. Use paid registration.' });
    }

    // Check registration deadline
    if (new Date() > new Date(event.registration_deadline)) {
      return res.status(400).json({ success: false, message: 'Registration deadline has passed' });
    }

    // Check if already registered
    const existingReg = await pool.query(
      'SELECT * FROM Registration WHERE event_id = $1 AND student_id = $2',
      [eventId, studentId]
    );

    if (existingReg.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'You are already registered for this event' });
    }

    // Check capacity
    const registeredCount = await pool.query(
      `SELECT COUNT(*) as count FROM Registration 
       WHERE event_id = $1 AND registration_status = 'Confirmed'`,
      [eventId]
    );

    if (parseInt(registeredCount.rows[0].count) >= event.capacity) {
      return res.status(400).json({ success: false, message: 'Event is full' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Create registration - confirmed immediately
      const regResult = await pool.query(
        `INSERT INTO Registration (event_id, student_id, registration_status, payment_required)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [eventId, studentId, 'Confirmed', false]
      );

      const registration = regResult.rows[0];

      // Generate QR code immediately
      const qrData = await createQRCode(registration.registration_id, event.event_date);

      await pool.query('COMMIT');

      res.status(201).json({
        success: true,
        message: 'Registration successful! QR code generated.',
        data: { registration, qrCodeData: qrData }
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Free registration error:', error);
    res.status(500).json({ success: false, message: error.message || 'Registration failed' });
  }
};

// @desc    Register for PAID event with bank slip
// @route   POST /api/registrations/paid
// @access  Private (Student only)
const registerPaidEvent = async (req, res) => {
  try {
    const { eventId, transactionReference } = req.body;
    const bankSlipFile = req.file;

    if (!eventId) {
      return res.status(400).json({ success: false, message: 'Event ID is required' });
    }

    if (!bankSlipFile) {
      return res.status(400).json({ success: false, message: 'Bank deposit slip is required' });
    }

    // Get student_id
    const studentResult = await pool.query(
      'SELECT student_id FROM Student WHERE user_id = $1',
      [req.user.user_id]
    );

    if (studentResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'User is not a student' });
    }

    const studentId = studentResult.rows[0].student_id;

    // Check event exists and is approved
    const eventResult = await pool.query(
      'SELECT * FROM Event WHERE event_id = $1 AND status = $2',
      [eventId, 'Approved']
    );

    if (eventResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found or not available' });
    }

    const event = eventResult.rows[0];

    // Check event is paid
    if (event.event_type !== 'Paid') {
      return res.status(400).json({ success: false, message: 'This is a free event. Use free registration.' });
    }

    // Check deadline
    if (new Date() > new Date(event.registration_deadline)) {
      return res.status(400).json({ success: false, message: 'Registration deadline has passed' });
    }

    // Check already registered
    const existingReg = await pool.query(
      'SELECT * FROM Registration WHERE event_id = $1 AND student_id = $2',
      [eventId, studentId]
    );

    if (existingReg.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'You are already registered for this event' });
    }

    // Check capacity
    const registeredCount = await pool.query(
      `SELECT COUNT(*) as count FROM Registration 
       WHERE event_id = $1 AND registration_status = 'Confirmed'`,
      [eventId]
    );

    if (parseInt(registeredCount.rows[0].count) >= event.capacity) {
      return res.status(400).json({ success: false, message: 'Event is full' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Create registration - pending payment
      const regResult = await pool.query(
        `INSERT INTO Registration (event_id, student_id, registration_status, payment_required, payment_status)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [eventId, studentId, 'Pending Payment', true, 'Pending']
      );

      const registration = regResult.rows[0];

      // Create payment record
      const bankSlipUrl = bankSlipFile.path;

      await pool.query(
        `INSERT INTO Payment (registration_id, student_id, event_id, amount, bank_slip_url, transaction_reference, verification_status)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [registration.registration_id, studentId, eventId, event.ticket_price, bankSlipUrl, transactionReference || null, 'Pending']
      );

      await pool.query('COMMIT');

      res.status(201).json({
        success: true,
        message: 'Registration submitted. Payment verification pending.',
        data: { registration, bankSlipUrl }
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Paid registration error:', error);
    res.status(500).json({ success: false, message: error.message || 'Registration failed' });
  }
};

// @desc    Get student's registrations
// @route   GET /api/registrations/my-registrations
// @access  Private (Student only)
const getMyRegistrations = async (req, res) => {
  try {
    const studentResult = await pool.query(
      'SELECT student_id FROM Student WHERE user_id = $1',
      [req.user.user_id]
    );

    if (studentResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'User is not a student' });
    }

    const result = await pool.query(
      `SELECT 
        r.*,
        e.event_name,
        e.event_date,
        e.start_time,
        e.end_time,
        e.event_type,
        e.ticket_price,
        v.venue_name,
        p.verification_status as payment_verification,
        p.rejection_reason,
        p.bank_slip_url,
        q.qr_code_data,
        a.check_in_time,
        CASE WHEN a.attendance_id IS NOT NULL THEN TRUE ELSE FALSE END as attended
      FROM Registration r
      JOIN Event e ON r.event_id = e.event_id
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      LEFT JOIN Payment p ON r.registration_id = p.registration_id
      LEFT JOIN QRCode q ON r.registration_id = q.registration_id
      LEFT JOIN Attendance a ON r.event_id = a.event_id AND r.student_id = a.student_id
      WHERE r.student_id = $1
      ORDER BY e.event_date DESC`,
      [studentResult.rows[0].student_id]
    );

    res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (error) {
    console.error('Get my registrations error:', error);
    res.status(500).json({ success: false, message: 'Error fetching registrations' });
  }
};

// @desc    Get pending payments (Organizer)
// @route   GET /api/registrations/pending-payments
// @access  Private (Organizer only)
const getPendingPayments = async (req, res) => {
  try {
    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an organizer' });
    }

    const result = await pool.query(
      `SELECT 
        p.*,
        r.registration_id,
        r.registration_date,
        e.event_name,
        e.event_date,
        s.index_number,
        u.first_name || ' ' || u.last_name as student_name,
        u.email as student_email
      FROM Payment p
      JOIN Registration r ON p.registration_id = r.registration_id
      JOIN Event e ON p.event_id = e.event_id
      JOIN Student s ON p.student_id = s.student_id
      JOIN "User" u ON s.user_id = u.user_id
      WHERE e.organizer_id = $1
      ORDER BY p.payment_date DESC`,
      [organizerResult.rows[0].organizer_id]
    );

    res.json({ success: true, count: result.rows.length, data: result.rows });
  } catch (error) {
    console.error('Get pending payments error:', error);
    res.status(500).json({ success: false, message: 'Error fetching pending payments' });
  }
};

// @desc    Approve payment
// @route   PUT /api/registrations/approve/:paymentId
// @access  Private (Organizer only)
const approvePayment = async (req, res) => {
  try {
    const { paymentId } = req.params;

    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // Get payment
    const paymentResult = await pool.query(
      `SELECT p.*, e.organizer_id, e.event_date
       FROM Payment p
       JOIN Event e ON p.event_id = e.event_id
       WHERE p.payment_id = $1`,
      [paymentId]
    );

    if (paymentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    const payment = paymentResult.rows[0];

    if (payment.organizer_id !== organizerId) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Update payment to Verified
      await pool.query(
        `UPDATE Payment SET verification_status = 'Verified', verified_by = $1, verification_date = CURRENT_TIMESTAMP
         WHERE payment_id = $2`,
        [organizerId, paymentId]
      );

      // Update registration to Confirmed
      await pool.query(
        `UPDATE Registration SET registration_status = 'Confirmed', payment_status = 'Approved'
         WHERE registration_id = $1`,
        [payment.registration_id]
      );

      // Generate QR code
      const qrData = await createQRCode(payment.registration_id, payment.event_date);

      await pool.query('COMMIT');

      res.json({
        success: true,
        message: 'Payment approved. QR code generated.',
        data: { qrCodeData: qrData }
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Approve payment error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reject payment
// @route   PUT /api/registrations/reject/:paymentId
// @access  Private (Organizer only)
const rejectPayment = async (req, res) => {
  try {
    const { paymentId } = req.params;
    const { reason } = req.body;

    if (!reason || reason.length < 20) {
      return res.status(400).json({ success: false, message: 'Rejection reason must be at least 20 characters' });
    }

    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // Get payment
    const paymentResult = await pool.query(
      `SELECT p.*, e.organizer_id
       FROM Payment p
       JOIN Event e ON p.event_id = e.event_id
       WHERE p.payment_id = $1`,
      [paymentId]
    );

    if (paymentResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Payment not found' });
    }

    if (paymentResult.rows[0].organizer_id !== organizerId) {
      return res.status(403).json({ success: false, message: 'Not authorized' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Update payment to Rejected
      await pool.query(
        `UPDATE Payment SET verification_status = 'Rejected', rejection_reason = $1, verification_date = CURRENT_TIMESTAMP
         WHERE payment_id = $2`,
        [reason, paymentId]
      );

      // Update registration
      await pool.query(
        `UPDATE Registration SET registration_status = 'Pending Payment', payment_status = 'Rejected'
         WHERE registration_id = $1`,
        [paymentResult.rows[0].registration_id]
      );

      await pool.query('COMMIT');

      res.json({ success: true, message: 'Payment rejected successfully' });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Reject payment error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Re-upload bank slip after rejection
// @route   PUT /api/registrations/reupload/:registrationId
// @access  Private (Student only)
const reuploadBankSlip = async (req, res) => {
  try {
    const { registrationId } = req.params;
    const { transactionReference } = req.body;
    const bankSlipFile = req.file;

    if (!bankSlipFile) {
      return res.status(400).json({ success: false, message: 'Bank slip is required' });
    }

    // Get student_id
    const studentResult = await pool.query(
      'SELECT student_id FROM Student WHERE user_id = $1',
      [req.user.user_id]
    );

    if (studentResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not a student' });
    }

    // Check registration belongs to student
    const regResult = await pool.query(
      'SELECT * FROM Registration WHERE registration_id = $1 AND student_id = $2',
      [registrationId, studentResult.rows[0].student_id]
    );

    if (regResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Registration not found' });
    }

    const bankSlipUrl = bankSlipFile.path;

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Update payment with new slip
      await pool.query(
        `UPDATE Payment SET 
          bank_slip_url = $1,
          transaction_reference = $2,
          verification_status = 'Pending',
          rejection_reason = NULL,
          verification_date = NULL
         WHERE registration_id = $3`,
        [bankSlipUrl, transactionReference || null, registrationId]
      );

      // Reset registration status
      await pool.query(
        `UPDATE Registration SET payment_status = 'Pending' WHERE registration_id = $1`,
        [registrationId]
      );

      await pool.query('COMMIT');

      res.json({
        success: true,
        message: 'Bank slip re-uploaded. Awaiting verification.',
        data: { bankSlipUrl }
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Reupload error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

module.exports = {
  registerFreeEvent,
  registerPaidEvent,
  getMyRegistrations,
  getPendingPayments,
  approvePayment,
  rejectPayment,
  reuploadBankSlip
};