import { notifyMany } from "../services/notification.service.js";
import { Op } from "sequelize";
import { findOwnedConcert } from "../services/concert.service.js";

import {
    sequelize,
    Concert,
    ConcertIncident,
    OrderTicket,
    Ticket,
    OrderDetail,
    Refund
} from "../models/index.js";

import {
    createRefund,
    sendRefundToMidtrans
} from "../services/refund.service.js";

import { success, error } from "../utils/response.js";


export const resolveConcertIncident = async (req, res) => {
    try {
        const concertId = Number(req.params.id);
        const adminId = req.user.id;

        const {
            reason_type,
            reason,
            resolution,
            refund_mode,
            refund_percentage,
            new_date
        } = req.body ?? {};

        const validReasons = [
            "organizer_fault",
            "platform_fault",
            "force_majeure",
            "other"
        ];

        if (!validReasons.includes(reason_type)) {
            return error(res, "Invalid incident reason type", 400);
        }

        if (!reason || !String(reason).trim()) {
            return error(res, "Incident reason is required", 400);
        }

        if (!["cancelled", "rescheduled"].includes(resolution)) {
            return error(res, "Invalid resolution", 400);
        }

        if (
            ["organizer_fault", "platform_fault"].includes(reason_type) &&
            (resolution !== "cancelled" || refund_mode !== "full")
        ) {
            return error(
                res,
                "Organizer/platform fault requires cancellation and full refunds",
                400
            );
        }

        if (resolution === "rescheduled") {
            const newDate = new Date(new_date);

            if (!new_date || Number.isNaN(newDate.getTime())) {
                return error(res, "A valid new_date is required", 400);
            }
        } else if (!["full", "partial"].includes(refund_mode)) {
            return error(res, "Choose full or partial refunds", 400);
        }

        let percentage = 100;

        if (refund_mode === "partial") {
            percentage = Number(refund_percentage);

            if (
                !Number.isFinite(percentage) ||
                percentage <= 0 ||
                percentage >= 100
            ) {
                return error(
                    res,
                    "Partial refund percentage must be between 0 and 100",
                    400
                );
            }
        }

        let incident;

        // Record the incident and update the concert atomically.
        await sequelize.transaction(async (t) => {
            const concert = await Concert.findByPk(concertId, {
                transaction: t,
                lock: t.LOCK.UPDATE
            });

            if (!concert) throw new Error("Concert not found");

            if (concert.status === "cancelled") {
                throw new Error("Concert is already cancelled");
            }

            const existingIncident = await ConcertIncident.findOne({
                where: { concert_id: concertId },
                transaction: t
            });

            if (existingIncident) {
                throw new Error(
                    "This concert already has an incident record"
                );
            }

            incident = await ConcertIncident.create({
                concert_id: concert.id,
                initiated_by: adminId,
                reason_type,
                reason: String(reason).trim(),
                resolution,
                refund_mode: resolution === "rescheduled"
                    ? "none"
                    : refund_mode,
                refund_percentage: resolution === "cancelled"
                    ? percentage
                    : null,
                previous_date: concert.date,
                new_date: resolution === "rescheduled"
                    ? new Date(new_date)
                    : null,
                processing_status: resolution === "rescheduled"
                    ? "completed"
                    : "processing"
            }, { transaction: t });

            if (resolution === "cancelled") {
                await concert.update({
                    status: "cancelled"
                }, { transaction: t });
            } else {
                await concert.update({
                    date: new Date(new_date)
                }, { transaction: t });
            }
        });

        // Rescheduling does not invalidate or refund existing tickets.
        if (resolution === "rescheduled") {
            return success(
                res,
                { incident },
                "Concert successfully rescheduled. Existing tickets remain valid."
            );
        }

        // Find all paid orders for this concert.
        const orders = await OrderTicket.findAll({
            where: {
                concert_id: concertId,
                status: "paid"
            },
            attributes: ["id"]
        });

        await notifyMany(
            orders.map(order => order.user_id),
            "Concert Cancelled",
            `The concert has been cancelled. Reason: ${String(reason).trim()}. Your ticket refund is being processed.`
        );

        const results = [];

        for (const order of orders) {
            try {
                const tickets = await Ticket.findAll({
                    where: {
                        concert_id: concertId,
                        status: {
                            [Op.in]: ["unused", "used"]
                        }
                    },
                    include: [{
                        model: OrderDetail,
                        as: "detail",
                        required: true,
                        where: { order_id: order.id }
                    }]
                });

                if (!tickets.length) {
                    results.push({
                        order_id: order.id,
                        status: "skipped",
                        message: "No unused tickets available for refund"
                    });
                    continue;
                }

                const refund = await createRefund({
                    orderId: order.id,
                    ticketIds: tickets.map(ticket => ticket.id),
                    userId: adminId,
                    source: "organizer",
                    reason: String(reason).trim(),
                    initialStatus: "processing",
                    refundPercentage: percentage,
                    incidentId: incident.id
                });

                await sendRefundToMidtrans(refund.id, adminId);

                results.push({
                    order_id: order.id,
                    refund_id: refund.id,
                    amount: Number(refund.amount),
                    status: "processing"
                });

            } catch (err) {
                results.push({
                    order_id: order.id,
                    status: "failed",
                    message: err.message
                });
            }
        }

        const failed = results.filter(
            item => item.status === "failed"
        ).length;

        const skipped = results.filter(
            item => item.status === "skipped"
        ).length;

        await incident.update({
            processing_status: failed > 0 || skipped > 0
                ? "partial_failed"
                : "processing"
        });

        return success(res, {
            incident,
            total_orders: orders.length,
            results
        }, "Concert cancelled. Refund processing has started.");

    } catch (err) {
        console.error("[Concert incident]", err);

        const status = err.message === "Concert not found"
            ? 404
            : 400;

        return error(res, err.message, status);
    }
};

export const getMyConcertIncident = async (req, res) => {
    try {
        // Make sure this concert belongs to the logged-in EO.
        const concert = await findOwnedConcert(
            req.params.id,
            req.user.id
        );

        if (!concert) {
            return error(res, "Concert not found", 404);
        }

        const incident = await ConcertIncident.findOne({
            where: {
                concert_id: concert.id
            },
            include: [{
                model: Refund,
                as: "refunds",
                attributes: [
                    "id",
                    "order_id",
                    "amount",
                    "status",
                    "failure_reason",
                    "created_at"
                ]
            }],
            order: [["id", "DESC"]]
        });

        return success(
            res,
            { incident },
            "Concert incident fetched"
        );

    } catch (err) {
        console.error("[EO concert incident]", err);
        return error(res, err.message, 500);
    }
};

// EO: view incident details and refund progress for their own concert
export const getOrganizerConcertIncident = async (req, res) => {
    try {
        const concert = await Concert.findOne({
            where: {
                id: req.params.id,
                created_by: req.user.id
            },
            attributes: ["id", "title"]
        });

        if (!concert) {
            return error(res, "Concert not found", 404);
        }

        const incident = await ConcertIncident.findOne({
            where: {
                concert_id: concert.id
            },
            include: [{
                model: Refund,
                as: "refunds",
                attributes: [
                    "id",
                    "order_id",
                    "amount",
                    "status",
                    "failure_reason",
                    "created_at",
                    "processed_at",
                    "bank_confirmed_at"
                ]
            }],
            order: [["created_at", "DESC"]]
        });

        return success(
            res,
            { incident },
            "Concert incident details fetched"
        );
    } catch (err) {
        console.error("[EO concert incident]", err);
        return error(res, err.message, 500);
    }
};
