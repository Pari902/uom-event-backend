const pool = require('../config/db');

// @desc    Get all pending organizers
// @route   GET /api/admin/organizers/pending
// @access  Private (Admin only)
const getPendingOrganizers = async (req, res) => {
  try {
    const query = `
      SELECT 
        o.organizer_id,
        o.user_id,
        o.organization_type,
        o.department_id,
        o.approval_status,
        u.first_name,
        u.last_name,
        u.email,
        u.phone_number,
        u.created_date as applied_at,
        d.department_name
      FROM Organizer o
      JOIN "User" u ON o.user_id = u.user_id
      LEFT JOIN Department d ON o.department_id = d.department_id
      WHERE o.approval_status = 'Pending'
      ORDER BY u.created_date ASC
    `;
    const result = await pool.query(query);
    res.json({
      success: true,
      count: result.rows.length,
      data: result.rows
    });
  } catch (error) {
    console.error('Get pending organizers error:', error);
    res.status(500).json({ success: false, message: 'Error fetching pending organizers' });
  }
};

// @desc    Approve organizer
// @route   PUT /api/admin/organizers/approve/:id
// @access  Private (Admin only)
const approveOrganizer = async (req, res) => {
  try {
    const { id } = req.params; // organizer_id
    const adminUserId = req.user.user_id;

    // Find organizer details
    const organizerCheck = await pool.query(
      'SELECT user_id FROM Organizer WHERE organizer_id = $1',
      [id]
    );

    if (organizerCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Organizer not found' });
    }

    const organizerUserId = organizerCheck.rows[0].user_id;

    // Begin transaction
    await pool.query('BEGIN');

    try {
      // Update Organizer table
      await pool.query(
        `UPDATE Organizer 
         SET approval_status = 'Approved', approved_by = $1, approved_date = CURRENT_TIMESTAMP, rejection_reason = NULL
         WHERE organizer_id = $2`,
        [adminUserId, id]
      );

      // Update User table
      await pool.query(
        `UPDATE "User" SET status = 'Active' WHERE user_id = $1`,
        [organizerUserId]
      );

      // Insert notification
      await pool.query(
        `INSERT INTO Notification (user_id, notification_type, title, message, is_read, created_date)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
        [
          organizerUserId,
          'Approval',
          'Organizer Account Approved',
          'Congratulations! Your request to become an event organizer has been approved. You can now log in and create events.',
          false
        ]
      );

      await pool.query('COMMIT');
      res.json({ success: true, message: 'Organizer account approved successfully' });
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    console.error('Approve organizer error:', error);
    res.status(500).json({ success: false, message: error.message || 'Error approving organizer' });
  }
};

// @desc    Reject organizer
// @route   PUT /api/admin/organizers/reject/:id
// @access  Private (Admin only)
const rejectOrganizer = async (req, res) => {
  try {
    const { id } = req.params; // organizer_id
    const { reason } = req.body;
    const adminUserId = req.user.user_id;

    if (!reason || reason.length < 10) {
      return res.status(400).json({ success: false, message: 'Rejection reason must be at least 10 characters long' });
    }

    // Find organizer details
    const organizerCheck = await pool.query(
      'SELECT user_id FROM Organizer WHERE organizer_id = $1',
      [id]
    );

    if (organizerCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Organizer not found' });
    }

    const organizerUserId = organizerCheck.rows[0].user_id;

    // Begin transaction
    await pool.query('BEGIN');

    try {
      // Update Organizer table
      await pool.query(
        `UPDATE Organizer 
         SET approval_status = 'Rejected', approved_by = $1, approved_date = CURRENT_TIMESTAMP, rejection_reason = $2
         WHERE organizer_id = $3`,
        [adminUserId, reason, id]
      );

      // Update User table
      await pool.query(
        `UPDATE "User" SET status = 'Inactive' WHERE user_id = $1`,
        [organizerUserId]
      );

      // Insert notification
      await pool.query(
        `INSERT INTO Notification (user_id, notification_type, title, message, is_read, created_date)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
        [
          organizerUserId,
          'Approval',
          'Organizer Account Rejected',
          `Your organizer registration request was rejected. Reason: ${reason}`,
          false
        ]
      );

      await pool.query('COMMIT');
      res.json({ success: true, message: 'Organizer account rejected successfully' });
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    console.error('Reject organizer error:', error);
    res.status(500).json({ success: false, message: error.message || 'Error rejecting organizer' });
  }
};

module.exports = {
  getPendingOrganizers,
  approveOrganizer,
  rejectOrganizer
};
