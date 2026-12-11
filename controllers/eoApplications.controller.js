import { randomBytes } from 'crypto';
import { Op } from 'sequelize';

import {
    sequelize,
    User,
    EOApplication
} from '../models/index.js';

import authService from '../services/auth.service.js';
import { sendEOCredentials } from '../services/email.service.js';
import { success, error } from '../utils/response.js';
import { isEmail } from '../utils/validate.js';
import { getPagination, paginated } from '../utils/pagination.js';

// Public: applicant submits an email
export const submitEOApplication = async (req, res) => {
    try {
        const email = String(req.body?.email || '').trim().toLowerCase();

        if (!email) {
            return error(res, 'Email is required', 400);
        }

        if (!isEmail(email)) {
            return error(res, 'Invalid email format', 400);
        }

        const existingUser = await User.findOne({ where: { email } });

        if (existingUser) {
            return error(res, 'This email is already registered', 409);
        }

        const existingApplication = await EOApplication.findOne({
            where: { email }
        });

        if (existingApplication) {
            if (existingApplication.status === 'pending') {
                return error(res, 'Your application is already pending', 409);
            }

            if (existingApplication.status === 'approved') {
                return error(res, 'This email has already been approved', 409);
            }

            // Allow an applicant with a rejected application to apply again.
            await existingApplication.update({
                status: 'pending',
                reviewed_by: null,
                reviewed_at: null,
                user_id: null
            });

            return success(
                res,
                { id: existingApplication.id, status: 'pending' },
                'Application resubmitted successfully',
                200
            );
        }

        const application = await EOApplication.create({ email });

        return success(
            res,
            { id: application.id, status: application.status },
            'EO application submitted successfully',
            201
        );

    } catch (err) {
        console.error('SUBMIT EO APPLICATION ERROR:', err);
        return error(res, 'Unable to submit application', 500);
    }
};


// Admin: list applications
export const getEOApplications = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);

        const where = {};

        if (req.query.status) {
            where.status = req.query.status;
        }

        const { rows, count } = await EOApplication.findAndCountAll({
            where,
            order: [['created_at', 'DESC']],
            limit,
            offset
        });

        return success(
            res,
            paginated(rows, count, page, limit),
            'EO applications fetched'
        );

    } catch (err) {
        console.error('GET EO APPLICATIONS ERROR:', err);
        return error(res, 'Unable to fetch applications', 500);
    }
};


// Admin: approve application and create EO account
export const approveEOApplication = async (req, res) => {
    try {
        const result = await sequelize.transaction(async (transaction) => {
            const application = await EOApplication.findByPk(req.params.id, {
                transaction,
                lock: transaction.LOCK.UPDATE
            });

            if (!application) {
                const err = new Error('Application not found');
                err.status = 404;
                throw err;
            }

            if (application.status !== 'pending') {
                const err = new Error('Application has already been reviewed');
                err.status = 409;
                throw err;
            }

            const email = application.email;

            const existingUser = await User.findOne({
                where: { email },
                transaction
            });

            if (existingUser) {
                const err = new Error('This email is already registered');
                err.status = 409;
                throw err;
            }

            // Generate a unique temporary password.
            const temporaryPassword = randomBytes(12).toString('base64url');

            // User.name is required by your existing users table.
            // Use the email prefix as a temporary display name.
            const displayName = email.split('@')[0].slice(0, 100);

            const eo = await User.create({
                name: displayName,
                email,
                password: await authService.hashPassword(temporaryPassword),
                role: 'event_organizer',
                is_active: true
            }, { transaction });

            // Send credentials before committing.
            // If sending fails, the transaction rolls back.
            await sendEOCredentials({
                email,
                password: temporaryPassword
            });

            await application.update({
                status: 'approved',
                reviewed_by: req.user.id,
                reviewed_at: new Date(),
                user_id: eo.id
            }, { transaction });

            return {
                application_id: application.id,
                user_id: eo.id,
                email
            };
        });

        return success(
            res,
            result,
            'Application approved and credentials emailed'
        );

    } catch (err) {
        console.error('APPROVE EO APPLICATION ERROR:', err);
        return error(
            res,
            err.message || 'Unable to approve application',
            err.status || 500
        );
    }
};


// Admin: reject application
export const rejectEOApplication = async (req, res) => {
    try {
        const application = await EOApplication.findByPk(req.params.id);

        if (!application) {
            return error(res, 'Application not found', 404);
        }

        if (application.status !== 'pending') {
            return error(res, 'Application has already been reviewed', 409);
        }

        await application.update({
            status: 'rejected',
            reviewed_by: req.user.id,
            reviewed_at: new Date()
        });

        return success(
            res,
            { id: application.id, status: application.status },
            'Application rejected'
        );

    } catch (err) {
        console.error('REJECT EO APPLICATION ERROR:', err);
        return error(res, 'Unable to reject application', 500);
    }
};