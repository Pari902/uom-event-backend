const pool = require('../config/db');

// @desc    Mark student attendance via QR code scan
// @route   POST /api/attendance/check-in
// @access  Private (Organizer only)
const markAttendance = async (req, res) => {
  try {
    const { eventId, qrCodeData } = req.body;

    if (!eventId || !qrCodeData) {
      return res.status(400).json({ success: false, message: 'Event ID and QR Code data are required' });
    }

    // 1. Get organizer info
    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not authorized as an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // 2. Decode QR Code Data
    const qrResult = await pool.query(
      'SELECT qr_id, registration_id FROM QRCode WHERE qr_code_data = $1',
      [qrCodeData]
    );

    if (qrResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Invalid QR Code' });
    }

    const { qr_id, registration_id } = qrResult.rows[0];

    // 3. Verify registration
    const regResult = await pool.query(
      `SELECT r.registration_id, r.event_id, r.student_id, r.registration_status, 
              u.first_name || ' ' || u.last_name as student_name, s.index_number
       FROM Registration r
       JOIN Student s ON r.student_id = s.student_id
       JOIN "User" u ON s.user_id = u.user_id
       WHERE r.registration_id = $1`,
      [registration_id]
    );

    if (regResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Registration record not found' });
    }

    const registration = regResult.rows[0];

    if (Number(registration.event_id) !== Number(eventId)) {
      return res.status(400).json({ success: false, message: 'This ticket is registered for a different event' });
    }

    if (registration.registration_status !== 'Confirmed') {
      return res.status(400).json({ success: false, message: 'Registration status is not Confirmed' });
    }

    // 4. Check if student is already checked in
    const checkInResult = await pool.query(
      'SELECT attendance_id FROM Attendance WHERE event_id = $1 AND student_id = $2',
      [eventId, registration.student_id]
    );

    if (checkInResult.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'Student has already checked in' });
    }

    // 5. Insert check-in record
    await pool.query(
      `INSERT INTO Attendance (event_id, student_id, qr_id, scanned_by)
       VALUES ($1, $2, $3, $4)`,
      [eventId, registration.student_id, qr_id, organizerId]
    );

    res.json({
      success: true,
      message: `Check-in successful for ${registration.student_name}!`,
      data: {
        studentName: registration.student_name,
        indexNumber: registration.index_number
      }
    });

  } catch (error) {
    console.error('Mark attendance error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Get check-in stats for an event
// @route   GET /api/attendance/stats/:eventId
// @access  Private (Organizer only)
const getEventAttendanceStats = async (req, res) => {
  try {
    const { eventId } = req.params;

    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not authorized as an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // Verify organizer owns the event
    const eventResult = await pool.query(
      'SELECT organizer_id FROM Event WHERE event_id = $1',
      [eventId]
    );

    if (eventResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    if (eventResult.rows[0].organizer_id !== organizerId) {
      return res.status(403).json({ success: false, message: 'Not authorized to view stats for this event' });
    }

    // Get count of registered students
    const regCountResult = await pool.query(
      "SELECT COUNT(*) as count FROM Registration WHERE event_id = $1 AND registration_status = 'Confirmed'",
      [eventId]
    );

    // Get count of checked-in students
    const checkInCountResult = await pool.query(
      "SELECT COUNT(*) as count FROM Attendance WHERE event_id = $1",
      [eventId]
    );

    res.json({
      success: true,
      data: {
        registeredCount: parseInt(regCountResult.rows[0].count),
        checkedInCount: parseInt(checkInCountResult.rows[0].count)
      }
    });

  } catch (error) {
    console.error('Get stats error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Get student check-in history
// @route   GET /api/attendance/my-history
// @access  Private (Student only)
const getStudentAttendanceHistory = async (req, res) => {
  try {
    // Get student_id
    const studentResult = await pool.query(
      'SELECT student_id FROM Student WHERE user_id = $1',
      [req.user.user_id]
    );

    if (studentResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'User is not a student' });
    }

    const studentId = studentResult.rows[0].student_id;

    // Query registrations with attendance left joined
    const result = await pool.query(
      `SELECT r.registration_id, r.event_id, r.registration_status, r.registration_date,
              e.event_name, e.description, e.event_category, e.event_date, e.start_time, e.end_time,
              v.venue_name,
              a.check_in_time,
              CASE WHEN a.attendance_id IS NOT NULL THEN TRUE ELSE FALSE END as attended
       FROM Registration r
       JOIN Event e ON r.event_id = e.event_id
       LEFT JOIN Venue v ON e.venue_id = v.venue_id
       LEFT JOIN Attendance a ON r.event_id = a.event_id AND r.student_id = a.student_id
       WHERE r.student_id = $1 AND r.registration_status = 'Confirmed'
       ORDER BY e.event_date DESC`,
      [studentId]
    );

    res.json({ success: true, count: result.rows.length, data: result.rows });

  } catch (error) {
    console.error('Get history error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Get organizer event analytics
// @route   GET /api/attendance/organizer-analytics
// @access  Private (Organizer only)
const getOrganizerAnalytics = async (req, res) => {
  try {
    // 1. Get organizer_id
    const organizerResult = await pool.query(
      'SELECT organizer_id FROM Organizer WHERE user_id = $1',
      [req.user.user_id]
    );

    if (organizerResult.rows.length === 0) {
      return res.status(403).json({ success: false, message: 'Not authorized as an organizer' });
    }

    const organizerId = organizerResult.rows[0].organizer_id;

    // 2. Query Event Turnout: Registration vs Attendance
    const regVsAttResult = await pool.query(
      `SELECT 
        e.event_name,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id AND r.registration_status = 'Confirmed') as registered_count,
        (SELECT COUNT(*) FROM Attendance a WHERE a.event_id = e.event_id) as checked_in_count
       FROM Event e
       WHERE e.organizer_id = $1 AND e.status = 'Approved'
       ORDER BY e.event_date ASC`,
      [organizerId]
    );

    // 3. Query Ticket Revenue Pipeline
    const revPipelineResult = await pool.query(
      `SELECT 
        p.verification_status,
        SUM(p.amount) as total_amount
       FROM Payment p
       JOIN Event e ON p.event_id = e.event_id
       WHERE e.organizer_id = $1
       GROUP BY p.verification_status`,
      [organizerId]
    );

    let verified = 0;
    let pending = 0;
    let rejected = 0;

    revPipelineResult.rows.forEach(row => {
      const amt = Number(row.total_amount || 0);
      if (row.verification_status === 'Verified') verified = amt;
      else if (row.verification_status === 'Pending') pending = amt;
      else if (row.verification_status === 'Rejected') rejected = amt;
    });

    // 4. Query Batch-wise Distribution
    const batchDistResult = await pool.query(
      `SELECT 
        SUBSTRING(s.index_number FROM 1 FOR 2) as batch_year,
        COUNT(r.registration_id) as count
       FROM Registration r
       JOIN Student s ON r.student_id = s.student_id
       JOIN Event e ON r.event_id = e.event_id
       WHERE e.organizer_id = $1 AND r.registration_status = 'Confirmed' 
         AND s.index_number IS NOT NULL AND s.index_number != ''
       GROUP BY SUBSTRING(s.index_number FROM 1 FOR 2)
       ORDER BY batch_year ASC`,
      [organizerId]
    );

    res.json({
      success: true,
      data: {
        registrationVsAttendance: regVsAttResult.rows.map(row => ({
          eventName: row.event_name,
          registered: parseInt(row.registered_count || 0),
          attended: parseInt(row.checked_in_count || 0)
        })),
        revenuePipeline: {
          verified,
          pending,
          rejected
        },
        batchDistribution: batchDistResult.rows.map(row => ({
          batch: `Batch ${row.batch_year}`,
          count: parseInt(row.count || 0)
        }))
      }
    });

  } catch (error) {
    console.error('Get organizer analytics error:', error);
    res.status(500).json({ success: false, message: error.message || 'Server error' });
  }
};

module.exports = {
  markAttendance,
  getEventAttendanceStats,
  getStudentAttendanceHistory,
  getOrganizerAnalytics
};

