const pool = require('../config/db');

// Helper: Get user's approver ID based on role
const getApproverInfo = async (userId, userType) => {
  let query;
  
  switch(userType) {
    case 'VenueManager':
      query = 'SELECT venue_manager_id as approver_id FROM VenueManager WHERE user_id = $1';
      break;
    case 'Treasurer':
      query = 'SELECT treasurer_id as approver_id FROM Treasurer WHERE user_id = $1';
      break;
    case 'Dean':
      query = 'SELECT dean_id as approver_id FROM Dean WHERE user_id = $1';
      break;
    case 'ViceChancellor':
      query = 'SELECT vc_id as approver_id FROM ViceChancellor WHERE user_id = $1';
      break;
    default:
      return null;
  }

  const result = await pool.query(query, [userId]);
  return result.rows.length > 0 ? result.rows[0].approver_id : null;
};

// @desc    Get pending approvals for current user's role
// @route   GET /api/approvals/pending
// @access  Private (VenueManager, Treasurer, Dean, ViceChancellor)
const getPendingApprovals = async (req, res) => {
  try {
    const userType = req.user.user_type;

    let approverType, approvalLevel;

    switch(userType) {
      case 'VenueManager':
        approverType = 'VenueManager';
        approvalLevel = 1;
        break;
      case 'Treasurer':
        approverType = 'Treasurer';
        approvalLevel = 2;
        break;
      case 'Dean':
        approverType = 'Dean';
        approvalLevel = 3;
        break;
      case 'ViceChancellor':
        approverType = 'ViceChancellor';
        approvalLevel = 4;
        break;
      default:
        return res.status(403).json({ success: false, message: 'Not authorized for approvals' });
    }

    const result = await pool.query(
      `SELECT 
        a.*,
        e.event_id, e.event_name, e.description, e.event_category, e.event_type,
        e.ticket_price, e.capacity, e.event_date, e.start_time, e.end_time, e.bank_details as bank_details,
        v.venue_name,
        u.first_name || ' ' || u.last_name as organizer_name,
        u.email as organizer_email,
        u.phone_number as organizer_phone,
        o.organization_type as organizer_type,
        COALESCE(d.department_name, o.organization_type) as organizer_department,
        (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id) as registration_count,
        vb.status as booking_status
      FROM Approval a
      JOIN Event e ON a.event_id = e.event_id
      JOIN Organizer o ON e.organizer_id = o.organizer_id
      JOIN "User" u ON o.user_id = u.user_id
      LEFT JOIN Venue v ON e.venue_id = v.venue_id
      LEFT JOIN Department d ON o.department_id = d.department_id
      LEFT JOIN VenueBooking vb ON e.event_id = vb.event_id
      WHERE a.approver_type = $1 
        AND a.approval_level = $2 
        AND a.approval_status IN ('Pending', 'Approved', 'Rejected')
        AND e.status IN ('Pending Approval', 'Approved', 'Rejected')
        AND (
          a.approval_level = 1 
          OR a.approval_status != 'Pending' 
          OR EXISTS (
            SELECT 1 FROM Approval prev 
            WHERE prev.event_id = a.event_id 
              AND prev.approval_level = a.approval_level - 1 
              AND prev.approval_status = 'Approved'
          )
        )
      ORDER BY a.approval_id ASC`,
      [approverType, approvalLevel]
    );

    // Get previous approvals for each event
    const eventsWithChain = await Promise.all(
      result.rows.map(async (event) => {
        const prevApprovals = await pool.query(
          `SELECT approval_level, approver_type, approval_status, approval_date, comments, rejection_reason
           FROM Approval
           WHERE event_id = $1 AND approval_level < $2
           ORDER BY approval_level ASC`,
          [event.event_id, approvalLevel]
        );

        const fullChain = await pool.query(
          `SELECT approval_level, approver_type, approval_status, approval_date, comments, rejection_reason
           FROM Approval
           WHERE event_id = $1
           ORDER BY approval_level ASC`,
          [event.event_id]
        );

        return { 
          ...event, 
          previousApprovals: prevApprovals.rows,
          approvalChain: fullChain.rows
        };
      })
    );

    res.json({ success: true, count: eventsWithChain.length, data: eventsWithChain });
  } catch (error) {
    console.error('Get pending approvals error:', error);
    res.status(500).json({ success: false, message: 'Error fetching pending approvals' });
  }
};

// @desc    Approve event
// @route   PUT /api/approvals/approve/:approvalId
// @access  Private (VenueManager, Treasurer, Dean, ViceChancellor)
const approveEvent = async (req, res) => {
  try {
    const { approvalId } = req.params;
    const { comments } = req.body;
    const userType = req.user.user_type;

    const approverId = await getApproverInfo(req.user.user_id, userType);

    if (!approverId) {
      return res.status(403).json({ success: false, message: 'Not authorized as approver' });
    }

    const approvalResult = await pool.query(
      'SELECT * FROM Approval WHERE approval_id = $1',
      [approvalId]
    );

    if (approvalResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Approval not found' });
    }

    const approval = approvalResult.rows[0];

    if (approval.approver_type !== userType) {
      return res.status(403).json({ success: false, message: 'User type does not match approver type' });
    }

    if (approval.approval_status !== 'Pending') {
      return res.status(400).json({ success: false, message: 'Already processed' });
    }

    // Check previous level approved (for levels 2-4)
    if (approval.approval_level > 1) {
      const prevApproval = await pool.query(
        `SELECT approval_status FROM Approval 
         WHERE event_id = $1 AND approval_level = $2`,
        [approval.event_id, approval.approval_level - 1]
      );

      if (prevApproval.rows.length === 0 || prevApproval.rows[0].approval_status !== 'Approved') {
        return res.status(400).json({ success: false, message: 'Previous level must be approved first' });
      }
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Update approval
      await pool.query(
        `UPDATE Approval SET 
          approval_status = 'Approved',
          approval_date = CURRENT_TIMESTAMP,
          approver_id = $1,
          comments = $2
         WHERE approval_id = $3`,
        [approverId, comments || null, approvalId]
      );

      // If Venue Manager approval (level 1), update VenueBooking status to Approved immediately
      if (approval.approval_level === 1) {
        await pool.query(
          `UPDATE VenueBooking SET status = 'Approved' WHERE event_id = $1`,
          [approval.event_id]
        );
      }

      // Check if final approval
      const maxLevelResult = await pool.query(
        `SELECT MAX(approval_level) as max_level FROM Approval WHERE event_id = $1`,
        [approval.event_id]
      );

      const maxLevel = maxLevelResult.rows[0].max_level;

      // If final approval, publish event
      if (approval.approval_level === maxLevel) {
        await pool.query(
          `UPDATE Event SET status = 'Approved', published_date = CURRENT_TIMESTAMP
           WHERE event_id = $1`,
          [approval.event_id]
        );

        await pool.query(
          `UPDATE VenueBooking SET status = 'Approved' WHERE event_id = $1`,
          [approval.event_id]
        );
      }

      await pool.query('COMMIT');

      res.json({
        success: true,
        message: approval.approval_level === maxLevel 
          ? 'Event approved and published!' 
          : 'Approval successful. Moved to next level.',
        isFinalApproval: approval.approval_level === maxLevel
      });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Approve event error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Reject event
// @route   PUT /api/approvals/reject/:approvalId
// @access  Private (VenueManager, Treasurer, Dean, ViceChancellor)
const rejectEvent = async (req, res) => {
  try {
    const { approvalId } = req.params;
    const { rejectionReason } = req.body;
    const userType = req.user.user_type;

    if (!rejectionReason || rejectionReason.length < 20) {
      return res.status(400).json({ success: false, message: 'Rejection reason must be at least 20 characters' });
    }

    const approverId = await getApproverInfo(req.user.user_id, userType);

    if (!approverId) {
      return res.status(403).json({ success: false, message: 'Not authorized as approver' });
    }

    const approvalResult = await pool.query(
      'SELECT * FROM Approval WHERE approval_id = $1',
      [approvalId]
    );

    if (approvalResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Approval not found' });
    }

    const approval = approvalResult.rows[0];

    if (approval.approver_type !== userType) {
      return res.status(403).json({ success: false, message: 'User type mismatch' });
    }

    if (approval.approval_status !== 'Pending') {
      return res.status(400).json({ success: false, message: 'Already processed' });
    }

    // BEGIN TRANSACTION
    await pool.query('BEGIN');

    try {
      // Update approval to Rejected
      await pool.query(
        `UPDATE Approval SET 
          approval_status = 'Rejected',
          approval_date = CURRENT_TIMESTAMP,
          approver_id = $1,
          rejection_reason = $2
         WHERE approval_id = $3`,
        [approverId, rejectionReason, approvalId]
      );

      // Reject all subsequent pending approvals in the chain
      await pool.query(
        `UPDATE Approval SET 
          approval_status = 'Rejected',
          approval_date = CURRENT_TIMESTAMP,
          rejection_reason = $1
         WHERE event_id = $2 AND approval_level > $3 AND approval_status = 'Pending'`,
        [`Rejected at ${userType} stage`, approval.event_id, approval.approval_level]
      );

      // Update event to Rejected
      await pool.query(
        `UPDATE Event SET status = 'Rejected' WHERE event_id = $1`,
        [approval.event_id]
      );

      await pool.query(
        `UPDATE VenueBooking SET status = 'Rejected' WHERE event_id = $1`,
        [approval.event_id]
      );

      await pool.query('COMMIT');

      res.json({ success: true, message: 'Event rejected successfully' });
    } catch (error) {
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Reject event error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get event approval chain
// @route   GET /api/approvals/event/:eventId
// @access  Public
const getEventApprovalStatus = async (req, res) => {
  try {
    const { eventId } = req.params;

    const result = await pool.query(
      `SELECT approval_id, approver_type, approval_level, approval_status, 
              approval_date, comments, rejection_reason
       FROM Approval
       WHERE event_id = $1
       ORDER BY approval_level ASC`,
      [eventId]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'No approval records found' });
    }

    res.json({ success: true, data: result.rows });
  } catch (error) {
    console.error('Get event approval error:', error);
    res.status(500).json({ success: false, message: 'Error fetching approval status' });
  }
};

// @desc    Check venue availability for automated system recommendation
// @route   GET /api/approvals/check-availability/:eventId
// @access  Private (VenueManager)
const checkVenueAvailability = async (req, res) => {
  try {
    const { eventId } = req.params;

    // 1. Get event details
    const eventResult = await pool.query(
      `SELECT event_id, event_name, venue_id, event_date, start_time, end_time FROM Event WHERE event_id = $1`,
      [eventId]
    );

    if (eventResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Event not found' });
    }

    const event = eventResult.rows[0];

    if (!event.venue_id) {
      return res.json({
        success: true,
        available: false,
        reason: 'No venue assigned',
        details: 'This event does not have a venue assigned.'
      });
    }

    // 2. Get venue details
    const venueResult = await pool.query(
      `SELECT venue_name, status FROM Venue WHERE venue_id = $1`,
      [event.venue_id]
    );

    if (venueResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Venue not found' });
    }

    const venue = venueResult.rows[0];

    // Check if venue is generally/manually set to Unavailable
    if (venue.status === 'Unavailable') {
      // Check if there is a specific block on this event's date first (to give a better reason)
      const blockedResult = await pool.query(
        `SELECT reason FROM BlockedVenueDates 
         WHERE venue_id = $1 
           AND start_date <= $2 
           AND end_date >= $2`,
        [event.venue_id, event.event_date]
      );

      if (blockedResult.rows.length > 0) {
        return res.json({
          success: true,
          available: false,
          reason: 'Maintenance Block',
          details: `Venue is blocked for maintenance: ${blockedResult.rows[0].reason}`
        });
      }

      // Otherwise, generic unavailable status
      return res.json({
        success: true,
        available: false,
        reason: 'Venue Unavailable',
        details: 'Venue is currently set as Unavailable.'
      });
    }

    // 3. Check specific maintenance blocks for the event's date
    const blockedResult = await pool.query(
      `SELECT reason FROM BlockedVenueDates 
       WHERE venue_id = $1 
         AND start_date <= $2 
         AND end_date >= $2`,
      [event.venue_id, event.event_date]
    );

    if (blockedResult.rows.length > 0) {
      return res.json({
        success: true,
        available: false,
        reason: 'Maintenance Block',
        details: `Venue is blocked for maintenance: ${blockedResult.rows[0].reason}`
      });
    }

    // 4. Check overlapping approved bookings
    const overlapResult = await pool.query(
      `SELECT vb.booking_id, vb.event_id, vb.start_time, vb.end_time, e.event_name 
       FROM VenueBooking vb
       JOIN Event e ON vb.event_id = e.event_id
       WHERE vb.venue_id = $1 
         AND vb.booking_date = $2 
         AND vb.status = 'Approved'
         AND vb.event_id != $3
         AND vb.start_time < $4
         AND vb.end_time > $5`,
      [event.venue_id, event.event_date, event.event_id, event.end_time, event.start_time]
    );

    if (overlapResult.rows.length > 0) {
      const conflict = overlapResult.rows[0];
      const start = conflict.start_time.substring(0, 5);
      const end = conflict.end_time.substring(0, 5);
      return res.json({
        success: true,
        available: false,
        reason: 'Already Booked',
        details: `Already booked for event "${conflict.event_name}" (${start} - ${end})`
      });
    }

    // No issues found
    return res.json({
      success: true,
      available: true,
      details: 'No conflicts or maintenance blocks detected.'
    });

  } catch (error) {
    console.error('Check venue availability error:', error);
    res.status(500).json({ success: false, message: 'Error checking venue availability' });
  }
};

module.exports = {
  getPendingApprovals,
  approveEvent,
  rejectEvent,
  getEventApprovalStatus,
  checkVenueAvailability
};