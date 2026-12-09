
import { Op } from 'sequelize';
import {
    Concert,
    ConcertSettlement,
    User
} from '../models/index.js';

import {
    finishConcert,
    refreshSettlement,
    approveSettlement,
    markSettlementPaid
} from '../services/settlement.service.js';

import { success, error } from '../utils/response.js';
import { getPagination, paginated } from '../utils/pagination.js';

// ADMIN: all settlements
export const getAllSettlements = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);

        const where = {};

        if (req.query.status) {
            where.status = req.query.status;
        }

        const { rows, count } = await ConcertSettlement.findAndCountAll({
            where,
            include: [
                {
                    model: Concert,
                    as: 'concert',
                    attributes: ['id', 'title', 'date', 'venue']
                },
                {
                    model: User,
                    as: 'organizer',
                    attributes: ['id', 'name', 'email']
                }
            ],
            order: [['created_at', 'DESC']],
            distinct: true,
            limit,
            offset
        });

        return success(
            res,
            paginated(rows, count, page, limit),
            'Settlements fetched'
        );
    } catch (err) {
        console.error('GET SETTLEMENTS:', err);
        return error(res, err.message, 500);
    }
};

// ADMIN: settlement details
export const getSettlementById = async (req, res) => {
    try {
        const settlement = await ConcertSettlement.findByPk(
            req.params.id,
            {
                include: [
                    {
                        model: Concert,
                        as: 'concert'
                    },
                    {
                        model: User,
                        as: 'organizer',
                        attributes: ['id', 'name', 'email', 'phone']
                    },
                    {
                        model: User,
                        as: 'approver',
                        attributes: ['id', 'name']
                    }
                ]
            }
        );

        if (!settlement) {
            return error(res, 'Settlement not found', 404);
        }

        return success(res, settlement, 'Settlement details fetched');
    } catch (err) {
        return error(res, err.message, 500);
    }
};

// ADMIN: mark concert finished
export const adminFinishConcert = async (req, res) => {
    try {
        const settlement = await finishConcert({
            concertId: req.params.concertId,
            adminId: req.user.id,
            finishedAt: req.body?.finished_at || new Date()
        });

        return success(
            res,
            settlement,
            'Concert finished. Seven-day settlement waiting period started.',
            201
        );
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// ADMIN: refresh calculation
export const adminRefreshSettlement = async (req, res) => {
    try {
        const settlement = await refreshSettlement(req.params.id);

        return success(
            res,
            settlement,
            'Settlement calculation refreshed'
        );
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// ADMIN: approve settlement
export const adminApproveSettlement = async (req, res) => {
    try {
        const settlement = await approveSettlement(
            req.params.id,
            req.user.id
        );

        return success(
            res,
            settlement,
            'Settlement approved'
        );
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// ADMIN: record simulated sandbox payout
export const adminMarkSettlementPaid = async (req, res) => {
    try {
        const settlement = await markSettlementPaid({
            settlementId: req.params.id,
            reference: req.body?.reference
        });

        return success(
            res,
            settlement,
            'Sandbox payout recorded successfully'
        );
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// EO: only their own settlement history
export const getMySettlements = async (req, res) => {
    try {
        const { page, limit, offset } = getPagination(req.query);

        const where = {
            eo_id: req.user.id
        };

        if (req.query.status) {
            where.status = req.query.status;
        }

        const { rows, count } = await ConcertSettlement.findAndCountAll({
            where,
            include: [{
                model: Concert,
                as: 'concert',
                attributes: ['id', 'title', 'date', 'venue']
            }],
            order: [['created_at', 'DESC']],
            distinct: true,
            limit,
            offset
        });

        return success(
            res,
            paginated(rows, count, page, limit),
            'Your settlements fetched'
        );
    } catch (err) {
        return error(res, err.message, 500);
    }
};

// EO: settlement detail, ownership enforced
export const getMySettlementById = async (req, res) => {
    try {
        const settlement = await ConcertSettlement.findOne({
            where: {
                id: req.params.id,
                eo_id: req.user.id
            },
            include: [{
                model: Concert,
                as: 'concert',
                attributes: ['id', 'title', 'date', 'venue']
            }]
        });

        if (!settlement) {
            return error(res, 'Settlement not found', 404);
        }

        return success(
            res,
            settlement,
            'Settlement details fetched'
        );
    } catch (err) {
        return error(res, err.message, 500);
    }
};
