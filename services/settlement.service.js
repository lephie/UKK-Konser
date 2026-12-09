
import { Op, fn, col } from 'sequelize';
import {
    sequelize,
    Concert,
    ConcertSettlement,
    OrderTicket,
    Refund
} from '../models/index.js';

const PLATFORM_FEE_RATE = 3.5;
const WAITING_DAYS = 7;
const WAITING_MS = WAITING_DAYS * 24 * 60 * 60 * 1000;

const money = (value) => Math.round(Number(value || 0));

const getConcertFinancials = async (concertId) => {
    const gross = await OrderTicket.sum('total_price', {
        where: {
            concert_id: concertId,
            status: 'paid'
        }
    });

    const refunds = await Refund.findAll({
        where: {
            status: 'succeeded'
        },
        include: [{
            model: OrderTicket,
            as: 'order',
            attributes: [],
            where: { concert_id: concertId },
            required: true
        }]
    });

    const pendingRefunds = await Refund.count({
        where: {
            status: {
                [Op.in]: ['requested', 'processing']
            }
        },
        include: [{
            model: OrderTicket,
            as: 'order',
            attributes: [],
            where: { concert_id: concertId },
            required: true
        }]
    });

    const grossRevenue = money(gross);

    const refundedAmount = refunds.reduce(
        (sum, refund) => sum + money(refund.amount),
        0
    );

    const eligibleRevenue = Math.max(
        grossRevenue - refundedAmount,
        0
    );

    const platformFee = Math.round(
        eligibleRevenue * PLATFORM_FEE_RATE / 100
    );

    const eoNet = eligibleRevenue - platformFee;

    return {
        grossRevenue,
        refundedAmount,
        eligibleRevenue,
        platformFee,
        eoNet,
        pendingRefunds
    };
};

// Admin marks a concert as finished.
export const finishConcert = async ({
    concertId,
    adminId,
    finishedAt = new Date()
}) => {
    const finishedDate = new Date(finishedAt);

    if (
        Number.isNaN(finishedDate.getTime()) ||
        finishedDate > new Date()
    ) {
        throw new Error('Invalid concert completion date');
    }

    return sequelize.transaction(async (t) => {
        const concert = await Concert.findByPk(concertId, {
            transaction: t,
            lock: t.LOCK.UPDATE
        });

        if (!concert) throw new Error('Concert not found');

        if (concert.status === 'cancelled') {
            throw new Error('Cannot settle a cancelled concert');
        }

        const existing = await ConcertSettlement.findOne({
            where: { concert_id: concert.id },
            transaction: t
        });

        if (existing) {
            throw new Error('Settlement already exists for this concert');
        }

        const releaseDate = new Date(
            finishedDate.getTime() + WAITING_MS
        );

        const settlement = await ConcertSettlement.create({
            concert_id: concert.id,
            eo_id: concert.created_by,

            concert_finished_at: finishedDate,
            release_available_at: releaseDate,

            platform_fee_rate: PLATFORM_FEE_RATE,
            status: 'waiting_period'
        }, { transaction: t });

        return settlement;
    });
};

// Recalculate financials from actual database transactions.
export const refreshSettlement = async (settlementId) => {
    return sequelize.transaction(async (t) => {
        const settlement = await ConcertSettlement.findByPk(
            settlementId,
            {
                transaction: t,
                lock: t.LOCK.UPDATE
            }
        );

        if (!settlement) throw new Error('Settlement not found');

        if (['approved', 'processing', 'paid', 'cancelled'].includes(settlement.status)) {
            return settlement;
        }

        const financials = await getConcertFinancials(
            settlement.concert_id
        );

        const now = new Date();
        const waitingFinished =
        now >= new Date(settlement.release_available_at);
        // const releaseDate = new Date(settlement.release_available_at);

        // console.log('[settlement] Refresh debug:', {
        //     now: now.toISOString(),
        //     releaseAvailableAt: settlement.release_available_at,
        //     parsedReleaseDate: releaseDate.toISOString(),
        //     waitingFinished: now >= releaseDate,
        //     pendingRefunds: financials.pendingRefunds
        // });


        let status = settlement.status;

        if (waitingFinished) {
            status = financials.pendingRefunds > 0
                ? 'disputed'
                : 'ready_for_review';
        } else {
            status = 'waiting_period';
        }

        await settlement.update({
            gross_revenue: financials.grossRevenue,
            refunded_amount: financials.refundedAmount,
            eligible_revenue: financials.eligibleRevenue,
            platform_fee_amount: financials.platformFee,
            eo_net_amount: financials.eoNet,
            status
        }, { transaction: t });

        return settlement;
    });
};

// Admin approves a settlement after the waiting period.
export const approveSettlement = async (settlementId, adminId) => {
    const settlement = await refreshSettlement(settlementId);

    if (settlement.status === 'disputed') {
        throw new Error(
            'Settlement is blocked by pending refund requests'
        );
    }

    if (settlement.status !== 'ready_for_review') {
        throw new Error('Settlement is not ready for approval');
    }

    await settlement.update({
        status: 'approved',
        approved_by: adminId,
        approved_at: new Date()
    });

    return settlement;
};

// Sandbox only: record the simulated EO payout.
export const markSettlementPaid = async ({
    settlementId,
    reference
}) => {
    return sequelize.transaction(async (t) => {
        const settlement = await ConcertSettlement.findByPk(
            settlementId,
            {
                transaction: t,
                lock: t.LOCK.UPDATE
            }
        );

        if (!settlement) throw new Error('Settlement not found');

        if (settlement.status !== 'approved') {
            throw new Error('Settlement must be approved first');
        }

        await settlement.update({
            status: 'paid',
            paid_at: new Date(),
            payout_reference: reference || null
        }, { transaction: t });

        return settlement;
    });
};

export const getConcertFinancialsForSettlement = getConcertFinancials;

export default {
    finishConcert,
    refreshSettlement,
    approveSettlement,
    markSettlementPaid,
    getConcertFinancialsForSettlement
};
