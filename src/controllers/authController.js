const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');

// Generate JWT token
const generateToken = (user) => {
  return jwt.sign({ id: user.user_id, user_type: user.user_type }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE
  });
};

// @desc    Register new user
// @route   POST /api/auth/register
// @access  Public
const register = async (req, res) => {
  try {
    const {
      email,
      password,
      firstName,
      lastName,
      phoneNumber,
      userType,
      // Student specific
      indexNumber,
      departmentId,
      facultyId,
      yearOfStudy,
      enrollmentYear,
      // Organizer specific
      organizationType
    } = req.body;

    // Validation
    if (!email || !password || !firstName || !lastName || !userType) {
      return res.status(400).json({
        success: false,
        message: 'Please provide all required fields'
      });
    }

    // Check if email format is correct (@uom.lk)
    if (!email.endsWith('@uom.lk')) {
      return res.status(400).json({
        success: false,
        message: 'Only UoM email addresses are allowed (@uom.lk)'
      });
    }

    // Check if user already exists
    const existingUser = await pool.query(
      'SELECT * FROM "User" WHERE email = $1',
      [email]
    );

    if (existingUser.rows.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Email already registered'
      });
    }

    // Hash password
    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(password, salt);

    // Determine initial status based on user type
    const initialStatus = userType === 'Organizer' ? 'Pending' : 'Active';

    // Begin transaction
    await pool.query('BEGIN');

    try {
      // Insert user
      const userResult = await pool.query(
        `INSERT INTO "User" (email, password_hash, first_name, last_name, phone_number, user_type, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING user_id, email, first_name, last_name, user_type, status`,
        [email, passwordHash, firstName, lastName, phoneNumber, userType, initialStatus]
      );

      const user = userResult.rows[0];

      // Insert into specific user type table
      if (userType === 'Student') {
        if (!indexNumber || !departmentId || !facultyId || !yearOfStudy || !enrollmentYear) {
          throw new Error('Student registration requires index number, department, faculty, year and enrollment year');
        }

        await pool.query(
          `INSERT INTO Student (user_id, index_number, department_id, faculty_id, year_of_study, enrollment_year)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [user.user_id, indexNumber, departmentId, facultyId, yearOfStudy, enrollmentYear]
        );
      } else if (userType === 'Organizer') {
        if (!organizationType) {
          throw new Error('Organizer registration requires organization type');
        }

        await pool.query(
          `INSERT INTO Organizer (user_id, organization_type, department_id, approval_status)
           VALUES ($1, $2, $3, $4)`,
          [user.user_id, organizationType, departmentId || null, 'Pending']
        );
      } else if (userType === 'VenueManager') {
        await pool.query(
          'INSERT INTO VenueManager (user_id) VALUES ($1)',
          [user.user_id]
        );
      } else if (userType === 'Treasurer') {
        if (!facultyId) {
          throw new Error('Treasurer registration requires faculty selection');
        }
        await pool.query(
          'INSERT INTO Treasurer (user_id, faculty_id) VALUES ($1, $2)',
          [user.user_id, facultyId]
        );
      } else if (userType === 'Dean') {
        if (!facultyId) {
          throw new Error('Dean registration requires faculty selection');
        }
        await pool.query(
          'INSERT INTO Dean (user_id, faculty_id) VALUES ($1, $2)',
          [user.user_id, facultyId]
        );
      } else if (userType === 'ViceChancellor') {
        await pool.query(
          'INSERT INTO ViceChancellor (user_id) VALUES ($1)',
          [user.user_id]
        );
      }

      // Commit transaction
      await pool.query('COMMIT');

      // Generate token
      const token = generateToken(user);

      res.status(201).json({
        success: true,
        message: 'User registered successfully',
        data: {
          user,
          token
        }
      });
    } catch (error) {
      // Rollback on error
      await pool.query('ROLLBACK');
      throw error;
    }
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({
      success: false,
      message: error.message || 'Error registering user'
    });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validation
    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide email and password'
      });
    }

    // Check if user exists
    const result = await pool.query(
      'SELECT * FROM "User" WHERE email = $1',
      [email]
    );

    if (result.rows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const user = result.rows[0];

    // Check if user is active
    if (user.status !== 'Active') {
      if (user.user_type === 'Organizer') {
        const orgResult = await pool.query(
          'SELECT approval_status, rejection_reason FROM Organizer WHERE user_id = $1',
          [user.user_id]
        );
        if (orgResult.rows.length > 0) {
          const org = orgResult.rows[0];
          if (org.approval_status === 'Rejected') {
            return res.status(401).json({
              success: false,
              message: `Your organizer registration was rejected. Reason: ${org.rejection_reason || 'No reason provided.'}`
            });
          }
          if (org.approval_status === 'Pending') {
            return res.status(401).json({
              success: false,
              message: 'Your registration request is pending admin approval.'
            });
          }
        }
      }
      return res.status(401).json({
        success: false,
        message: 'Account is not active. Please contact administrator.'
      });
    }

    // Check password
    const isPasswordValid = await bcrypt.compare(password, user.password_hash);

    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Update last login
    await pool.query(
      'UPDATE "User" SET last_login = CURRENT_TIMESTAMP WHERE user_id = $1',
      [user.user_id]
    );

    // Generate token
    const token = generateToken(user);

    // Remove password from response
    delete user.password_hash;

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user,
        token
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Error logging in'
    });
  }
};

// @desc    Get current logged in user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    // req.user is set by protect middleware
    const userId = req.user.user_id;
    const userType = req.user.user_type;

    let userData = { ...req.user };

    // Get additional data based on user type
    if (userType === 'Student') {
      const studentData = await pool.query(
        `SELECT s.*, d.department_name, f.faculty_name 
         FROM Student s
         JOIN Department d ON s.department_id = d.department_id
         JOIN Faculty f ON s.faculty_id = f.faculty_id
         WHERE s.user_id = $1`,
        [userId]
      );
      userData.studentInfo = studentData.rows[0];
    } else if (userType === 'Organizer') {
      const organizerData = await pool.query(
        `SELECT o.*, d.department_name 
         FROM Organizer o
         LEFT JOIN Department d ON o.department_id = d.department_id
         WHERE o.user_id = $1`,
        [userId]
      );
      userData.organizerInfo = organizerData.rows[0];
    } else if (userType === 'VenueManager') {
      const venueManagerData = await pool.query(
        'SELECT * FROM VenueManager WHERE user_id = $1',
        [userId]
      );
      userData.venueManagerInfo = venueManagerData.rows[0];
    } else if (userType === 'Treasurer') {
      const treasurerData = await pool.query(
        'SELECT * FROM Treasurer WHERE user_id = $1',
        [userId]
      );
      userData.treasurerInfo = treasurerData.rows[0];
    } else if (userType === 'Dean') {
      const deanData = await pool.query(
        `SELECT d.*, f.faculty_name 
         FROM Dean d
         LEFT JOIN Faculty f ON d.faculty_id = f.faculty_id
         WHERE d.user_id = $1`,
        [userId]
      );
      userData.deanInfo = deanData.rows[0];
    } else if (userType === 'ViceChancellor') {
      const vcData = await pool.query(
        'SELECT * FROM ViceChancellor WHERE user_id = $1',
        [userId]
      );
      userData.vcInfo = vcData.rows[0];
    }

    res.json({
      success: true,
      data: userData
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching user data'
    });
  }
};

module.exports = {
  register,
  login,
  getMe
};