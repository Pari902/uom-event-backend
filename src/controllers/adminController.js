const pool = require('../config/db');
const bcrypt = require('bcrypt');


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

// @desc    Get all users with child profiles
// @route   GET /api/admin/users
// @access  Private (Admin only)
const getAllUsers = async (req, res) => {
  try {
    const query = `
      SELECT 
        u.user_id,
        u.first_name,
        u.last_name,
        u.email,
        u.phone_number,
        u.user_type,
        u.status,
        d.department_name,
        f.faculty_name,
        o.organization_type,
        s.index_number,
        s.year_of_study,
        s.enrollment_year,
        s.department_id as student_dept_id,
        s.faculty_id as student_faculty_id,
        o.department_id as org_dept_id,
        t.faculty_id as treasurer_faculty_id,
        dn.faculty_id as dean_faculty_id
      FROM "User" u
      LEFT JOIN Student s ON u.user_id = s.user_id
      LEFT JOIN Organizer o ON u.user_id = o.user_id
      LEFT JOIN Treasurer t ON u.user_id = t.user_id
      LEFT JOIN Dean dn ON u.user_id = dn.user_id
      LEFT JOIN Department d ON COALESCE(s.department_id, o.department_id) = d.department_id
      LEFT JOIN Faculty f ON COALESCE(s.faculty_id, t.faculty_id, dn.faculty_id) = f.faculty_id
      ORDER BY u.user_id DESC
    `;
    const result = await pool.query(query);
    res.json({
      success: true,
      data: result.rows
    });
  } catch (error) {
    console.error('Get all users error:', error);
    res.status(500).json({ success: false, message: 'Error fetching users' });
  }
};

// @desc    Manually create user
// @route   POST /api/admin/users
// @access  Private (Admin only)
const createUser = async (req, res) => {
  const {
    email,
    password,
    firstName,
    lastName,
    phoneNumber,
    userType,
    status,
    indexNumber,
    departmentId,
    facultyId,
    yearOfStudy,
    enrollmentYear,
    organizationType
  } = req.body;

  try {
    if (!email || !password || !firstName || !lastName || !userType) {
      return res.status(400).json({ success: false, message: 'Missing required user details' });
    }

    const userCheck = await pool.query('SELECT user_id FROM "User" WHERE email = $1', [email]);
    if (userCheck.rows.length > 0) {
      return res.status(400).json({ success: false, message: 'User with this email already exists' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    await pool.query('BEGIN');

    try {
      const userResult = await pool.query(
        `INSERT INTO "User" (email, password_hash, first_name, last_name, phone_number, user_type, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING user_id`,
        [email, passwordHash, firstName, lastName, phoneNumber || null, userType, status || 'Active']
      );

      const userId = userResult.rows[0].user_id;

      if (userType === 'Student') {
        await pool.query(
          `INSERT INTO Student (user_id, index_number, department_id, faculty_id, year_of_study, enrollment_year)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [userId, indexNumber || null, departmentId || null, facultyId || null, yearOfStudy || null, enrollmentYear || null]
        );
      } else if (userType === 'Organizer') {
        await pool.query(
          `INSERT INTO Organizer (user_id, organization_type, department_id, approval_status)
           VALUES ($1, $2, $3, $4)`,
          [userId, organizationType || 'Club', departmentId || null, 'Approved']
        );
      } else if (userType === 'VenueManager') {
        await pool.query('INSERT INTO VenueManager (user_id) VALUES ($1)', [userId]);
      } else if (userType === 'Treasurer') {
        await pool.query('INSERT INTO Treasurer (user_id, faculty_id) VALUES ($1, $2)', [userId, facultyId || null]);
      } else if (userType === 'Dean') {
        await pool.query('INSERT INTO Dean (user_id, faculty_id) VALUES ($1, $2)', [userId, facultyId || null]);
      } else if (userType === 'ViceChancellor') {
        await pool.query('INSERT INTO ViceChancellor (user_id) VALUES ($1)', [userId]);
      }

      await pool.query('COMMIT');
      res.status(201).json({ success: true, message: 'User created successfully' });
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ success: false, message: error.message || 'Error creating user' });
  }
};

// @desc    Edit user details and role
// @route   PUT /api/admin/users/:id
// @access  Private (Admin only)
const updateUser = async (req, res) => {
  const { id } = req.params;
  const {
    email,
    firstName,
    lastName,
    phoneNumber,
    userType,
    status,
    indexNumber,
    departmentId,
    facultyId,
    yearOfStudy,
    enrollmentYear,
    organizationType
  } = req.body;

  try {
    const currentCheck = await pool.query('SELECT user_type FROM "User" WHERE user_id = $1', [id]);
    if (currentCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const currentRole = currentCheck.rows[0].user_type;

    await pool.query('BEGIN');

    try {
      await pool.query(
        `UPDATE "User"
         SET email = $1, first_name = $2, last_name = $3, phone_number = $4, user_type = $5, status = $6
         WHERE user_id = $7`,
        [email, firstName, lastName, phoneNumber || null, userType, status, id]
      );

      if (currentRole !== userType) {
        if (currentRole === 'Student') {
          await pool.query('DELETE FROM Student WHERE user_id = $1', [id]);
        } else if (currentRole === 'Organizer') {
          await pool.query('DELETE FROM Organizer WHERE user_id = $1', [id]);
        } else if (currentRole === 'VenueManager') {
          await pool.query('DELETE FROM VenueManager WHERE user_id = $1', [id]);
        } else if (currentRole === 'Treasurer') {
          await pool.query('DELETE FROM Treasurer WHERE user_id = $1', [id]);
        } else if (currentRole === 'Dean') {
          await pool.query('DELETE FROM Dean WHERE user_id = $1', [id]);
        } else if (currentRole === 'ViceChancellor') {
          await pool.query('DELETE FROM ViceChancellor WHERE user_id = $1', [id]);
        }

        if (userType === 'Student') {
          await pool.query(
            `INSERT INTO Student (user_id, index_number, department_id, faculty_id, year_of_study, enrollment_year)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [id, indexNumber || null, departmentId || null, facultyId || null, yearOfStudy || null, enrollmentYear || null]
          );
        } else if (userType === 'Organizer') {
          await pool.query(
            `INSERT INTO Organizer (user_id, organization_type, department_id, approval_status)
             VALUES ($1, $2, $3, $4)`,
            [id, organizationType || 'Club', departmentId || null, 'Approved']
          );
        } else if (userType === 'VenueManager') {
          await pool.query('INSERT INTO VenueManager (user_id) VALUES ($1)', [id]);
        } else if (userType === 'Treasurer') {
          await pool.query('INSERT INTO Treasurer (user_id, faculty_id) VALUES ($1, $2)', [id, facultyId || null]);
        } else if (userType === 'Dean') {
          await pool.query('INSERT INTO Dean (user_id, faculty_id) VALUES ($1, $2)', [id, facultyId || null]);
        } else if (userType === 'ViceChancellor') {
          await pool.query('INSERT INTO ViceChancellor (user_id) VALUES ($1)', [id]);
        }
      } else {
        if (userType === 'Student') {
          await pool.query(
            `UPDATE Student
             SET index_number = $1, department_id = $2, faculty_id = $3, year_of_study = $4, enrollment_year = $5
             WHERE user_id = $6`,
            [indexNumber || null, departmentId || null, facultyId || null, yearOfStudy || null, enrollmentYear || null, id]
          );
        } else if (userType === 'Organizer') {
          await pool.query(
            `UPDATE Organizer
             SET organization_type = $1, department_id = $2
             WHERE user_id = $3`,
            [organizationType || 'Club', departmentId || null, id]
          );
        } else if (userType === 'Treasurer') {
          await pool.query(
            `UPDATE Treasurer SET faculty_id = $1 WHERE user_id = $2`,
            [facultyId || null, id]
          );
        } else if (userType === 'Dean') {
          await pool.query(
            `UPDATE Dean SET faculty_id = $1 WHERE user_id = $2`,
            [facultyId || null, id]
          );
        }
      }

      await pool.query('COMMIT');
      res.json({ success: true, message: 'User updated successfully' });
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    console.error('Update user error:', error);
    if (error.code === '23503') {
      return res.status(400).json({
        success: false,
        message: 'Cannot change user role: this user has associated registrations, events, or approvals in the system. Please delete or reassign those records first.'
      });
    }
    res.status(500).json({ success: false, message: error.message || 'Error updating user' });
  }
};

// @desc    Delete user
// @route   DELETE /api/admin/users/:id
// @access  Private (Admin only)
const deleteUser = async (req, res) => {
  const { id } = req.params;

  try {
    const userCheck = await pool.query('SELECT user_type FROM "User" WHERE user_id = $1', [id]);
    if (userCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const role = userCheck.rows[0].user_type;

    await pool.query('BEGIN');

    try {
      if (role === 'Student') {
        await pool.query('DELETE FROM Student WHERE user_id = $1', [id]);
      } else if (role === 'Organizer') {
        await pool.query('DELETE FROM Organizer WHERE user_id = $1', [id]);
      } else if (role === 'VenueManager') {
        await pool.query('DELETE FROM VenueManager WHERE user_id = $1', [id]);
      } else if (role === 'Treasurer') {
        await pool.query('DELETE FROM Treasurer WHERE user_id = $1', [id]);
      } else if (role === 'Dean') {
        await pool.query('DELETE FROM Dean WHERE user_id = $1', [id]);
      } else if (role === 'ViceChancellor') {
        await pool.query('DELETE FROM ViceChancellor WHERE user_id = $1', [id]);
      }

      await pool.query('DELETE FROM "User" WHERE user_id = $1', [id]);

      await pool.query('COMMIT');
      res.json({ success: true, message: 'User deleted successfully' });
    } catch (err) {
      await pool.query('ROLLBACK');
      throw err;
    }
  } catch (error) {
    console.error('Delete user error:', error);
    if (error.code === '23503') {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete user: this user has associated registrations, events, or approvals in the system. Please delete or reassign those records first.'
      });
    }
    res.status(500).json({ success: false, message: error.message || 'Error deleting user' });
  }
};

// @desc    Toggle user status (Active/Inactive)
// @route   PUT /api/admin/users/:id/status
// @access  Private (Admin only)
const toggleUserStatus = async (req, res) => {
  const { id } = req.params;

  try {
    const userCheck = await pool.query('SELECT status FROM "User" WHERE user_id = $1', [id]);
    if (userCheck.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    const currentStatus = userCheck.rows[0].status;
    const newStatus = currentStatus === 'Active' ? 'Inactive' : 'Active';

    await pool.query(
      `UPDATE "User" SET status = $1 WHERE user_id = $2`,
      [newStatus, id]
    );

    res.json({ success: true, message: `User status changed to ${newStatus}`, data: { status: newStatus } });
  } catch (error) {
    console.error('Toggle status error:', error);
    res.status(500).json({ success: false, message: 'Error toggling user status' });
  }
};

// @desc    Reset user password
// @route   PUT /api/admin/users/:id/reset-password
// @access  Private (Admin only)
const resetUserPassword = async (req, res) => {
  const { id } = req.params;
  const { password } = req.body;

  try {
    if (!password || password.trim().length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters long' });
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    const result = await pool.query(
      `UPDATE "User" SET password_hash = $1 WHERE user_id = $2`,
      [passwordHash, id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    res.json({ success: true, message: 'Password reset successfully' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, message: 'Error resetting password' });
  }
};

// @desc    Get system overview analytics
// @route   GET /api/admin/overview-analytics
// @access  Private (Admin only)
const getOverviewAnalytics = async (req, res) => {
  try {
    const usersCountRes = await pool.query('SELECT COUNT(*) FROM "User"');
    const eventsCountRes = await pool.query('SELECT COUNT(*) FROM Event');
    const activeRegCountRes = await pool.query("SELECT COUNT(*) FROM Registration WHERE registration_status = 'Confirmed'");
    const totalRevRes = await pool.query("SELECT COALESCE(SUM(amount), 0) as total FROM Payment WHERE verification_status = 'Verified'");

    const totalUsers = parseInt(usersCountRes.rows[0].count || 0);
    const totalEvents = parseInt(eventsCountRes.rows[0].count || 0);
    const activeRegistrations = parseInt(activeRegCountRes.rows[0].count || 0);
    const totalRevenue = parseFloat(totalRevRes.rows[0].total || 0);

    const userGrowthRes = await pool.query(`
      SELECT 
        to_char(created_date, 'Mon') as month_name,
        EXTRACT(MONTH FROM created_date) as month_num,
        COUNT(user_id) as count
      FROM "User"
      WHERE created_date >= CURRENT_DATE - INTERVAL '6 months'
      GROUP BY to_char(created_date, 'Mon'), EXTRACT(MONTH FROM created_date)
      ORDER BY month_num ASC
    `);

    const eventStatsRes = await pool.query(`
      SELECT status, COUNT(*) as count 
      FROM Event 
      GROUP BY status
    `);

    const topDeptsRes = await pool.query(`
      SELECT 
        d.department_name as name, 
        COUNT(r.registration_id) as count
      FROM Registration r
      JOIN Student s ON r.student_id = s.student_id
      JOIN Department d ON s.department_id = d.department_id
      WHERE r.registration_status = 'Confirmed'
      GROUP BY d.department_name
      ORDER BY count DESC
      LIMIT 5
    `);

    const recentActivityRes = await pool.query(`
      (
        SELECT 
          'user_signup' as type,
          first_name || ' ' || last_name || ' registered as a new ' || user_type as action,
          email as user,
          to_char(created_date, 'YYYY-MM-DD HH24:MI') as timestamp,
          created_date as sort_date
        FROM "User"
        ORDER BY created_date DESC
        LIMIT 5
      )
      UNION ALL
      (
        SELECT 
          'event_created' as type,
          'New event submitted: ' || event_name as action,
          status as user,
          to_char(created_date, 'YYYY-MM-DD HH24:MI') as timestamp,
          created_date as sort_date
        FROM Event
        ORDER BY created_date DESC
        LIMIT 5
      )
      ORDER BY sort_date DESC
      LIMIT 6
    `);

    res.json({
      success: true,
      data: {
        metrics: {
          totalUsers,
          totalEvents,
          activeRegistrations,
          totalRevenue
        },
        userGrowth: userGrowthRes.rows.map(row => ({
          name: row.month_name,
          students: parseInt(row.count || 0)
        })),
        eventStats: eventStatsRes.rows.map(row => ({
          name: row.status,
          value: parseInt(row.count || 0)
        })),
        topDepartments: topDeptsRes.rows.map(row => ({
          name: row.name,
          engagement: parseInt(row.count || 0)
        })),
        recentActivity: recentActivityRes.rows.map((row, index) => ({
          id: index + 1,
          type: row.type === 'user_signup' ? 'info' : 'success',
          action: row.action,
          user: row.user,
          timestamp: row.timestamp
        }))
      }
    });

  } catch (error) {
    console.error('Get overview analytics error:', error);
    res.status(500).json({ success: false, message: 'Error fetching overview analytics' });
  }
};

// @desc    Get system report data
// @route   GET /api/admin/reports
// @access  Private (Admin only)
const getReportData = async (req, res) => {
  const { type, startDate, endDate, limit } = req.query;

  if (!type) {
    return res.status(400).json({ success: false, message: 'Report type is required' });
  }

  try {
    let query = '';
    const queryParams = [];
    let paramIndex = 1;

    if (type === 'event_performance') {
      query = `
        SELECT 
          e.event_id,
          e.event_name,
          e.event_date,
          e.status,
          e.capacity,
          u.first_name || ' ' || u.last_name as organizer_name,
          o.organization_type as organizer_type,
          v.venue_name,
          (SELECT COUNT(*) FROM Registration r WHERE r.event_id = e.event_id AND r.registration_status = 'Confirmed') as registered_count,
          (SELECT COUNT(*) FROM Attendance a WHERE a.event_id = e.event_id) as checked_in_count
        FROM Event e
        LEFT JOIN "User" u ON e.organizer_id = u.user_id
        LEFT JOIN Organizer o ON e.organizer_id = o.user_id
        LEFT JOIN Venue v ON e.venue_id = v.venue_id
        WHERE 1=1
      `;
      if (startDate) {
        query += ` AND e.event_date >= $${paramIndex}`;
        queryParams.push(startDate);
        paramIndex++;
      }
      if (endDate) {
        query += ` AND e.event_date <= $${paramIndex}`;
        queryParams.push(endDate);
        paramIndex++;
      }
      query += ` ORDER BY e.event_date DESC`;

    } else if (type === 'financial_revenue') {
      query = `
        SELECT 
          p.payment_id,
          p.amount,
          p.verification_status,
          p.transaction_reference,
          p.payment_date,
          e.event_name,
          e.ticket_price,
          u.first_name || ' ' || u.last_name as student_name,
          u.email as student_email
        FROM Payment p
        JOIN Registration r ON p.registration_id = r.registration_id
        JOIN Event e ON r.event_id = e.event_id
        JOIN Student s ON r.student_id = s.student_id
        JOIN "User" u ON s.user_id = u.user_id
        WHERE 1=1
      `;
      if (startDate) {
        query += ` AND p.payment_date >= $${paramIndex}`;
        queryParams.push(startDate);
        paramIndex++;
      }
      if (endDate) {
        query += ` AND p.payment_date <= $${paramIndex}`;
        queryParams.push(endDate);
        paramIndex++;
      }
      query += ` ORDER BY p.payment_date DESC`;

    } else if (type === 'student_engagement') {
      query = `
        SELECT 
          d.department_name,
          f.faculty_name,
          COUNT(DISTINCT r.student_id) as unique_students,
          COUNT(r.registration_id) as total_registrations,
          SUM(CASE WHEN EXISTS (
            SELECT 1 FROM Attendance a 
            WHERE a.event_id = r.event_id AND a.student_id = r.student_id
          ) THEN 1 ELSE 0 END) as checked_in_count,
          COALESCE(SUM(p.amount), 0) as total_paid
        FROM Registration r
        JOIN Student s ON r.student_id = s.student_id
        JOIN Department d ON s.department_id = d.department_id
        JOIN Faculty f ON s.faculty_id = f.faculty_id
        LEFT JOIN Payment p ON r.registration_id = p.registration_id AND p.verification_status = 'Verified'
        WHERE r.registration_status = 'Confirmed'
      `;
      if (startDate) {
        query += ` AND r.registration_date >= $${paramIndex}`;
        queryParams.push(startDate);
        paramIndex++;
      }
      if (endDate) {
        query += ` AND r.registration_date <= $${paramIndex}`;
        queryParams.push(endDate);
        paramIndex++;
      }
      query += ` GROUP BY d.department_name, f.faculty_name ORDER BY total_registrations DESC`;

    } else if (type === 'user_registry') {
      query = `
        SELECT 
          u.user_id,
          u.first_name,
          u.last_name,
          u.email,
          u.phone_number,
          u.user_type,
          u.status,
          u.created_date
        FROM "User" u
        WHERE 1=1
      `;
      if (startDate) {
        query += ` AND u.created_date >= $${paramIndex}`;
        queryParams.push(startDate);
        paramIndex++;
      }
      if (endDate) {
        query += ` AND u.created_date <= $${paramIndex}`;
        queryParams.push(endDate);
        paramIndex++;
      }
      query += ` ORDER BY u.created_date DESC`;

    } else {
      return res.status(400).json({ success: false, message: 'Invalid report type' });
    }

    if (limit && limit !== 'all') {
      query += ` LIMIT $${paramIndex}`;
      queryParams.push(parseInt(limit));
    }

    const result = await pool.query(query, queryParams);
    res.json({
      success: true,
      data: result.rows
    });

  } catch (error) {
    console.error('Get report data error:', error);
    res.status(500).json({ success: false, message: 'Error generating report' });
  }
};

module.exports = {
  getPendingOrganizers,
  approveOrganizer,
  rejectOrganizer,
  getAllUsers,
  createUser,
  updateUser,
  deleteUser,
  toggleUserStatus,
  resetUserPassword,
  getOverviewAnalytics,
  getReportData
};
