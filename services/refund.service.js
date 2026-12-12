import { randomUUID } from "crypto";
import { Op } from "sequelize";
import { sequelize, OrderTicket, OrderDetail, Ticket, Refund, RefundTicket, Concert
} from "../models/index.js";

import { refundTransaction, getTransactionStatus } from "./payment.service.js";

const money = (value) => Math.round(Number(value));

/**
 * Creates a refund record and reserves the selected tickets.
 *
 * Customer request: status = requested
 * Organizer refund: status = processing
 */

export const createRefund = async ({
    orderId,
    ticketIds,
    userId,
    source,
    reason,
    initialStatus = "requested",
    refundPercentage = 100,
    incidentId = null
}) => {
    if (!Array.isArray(ticketIds) || ticketIds.length === 0) {
        throw new Error("Select at least one ticket");
    }

    const uniqueIds = [...new Set(ticketIds.map(Number))];

    if (
        uniqueIds.some(id => !Number.isInteger(id) || id <= 0) ||
        uniqueIds.length !== ticketIds.length
    ) {
        throw new Error("Invalid or duplicate ticket IDs");
    }

    const percentage = Number(refundPercentage);

    if (
        !Number.isFinite(percentage) ||
        percentage <= 0 ||
        percentage > 100
    ) {
        throw new Error("Refund percentage must be between 0 and 100");
    }

    if (!["customer", "organizer"].includes(source)) {
        throw new Error("Invalid refund source");
    }

    if (
        !["requested", "processing"].includes(initialStatus)
    ) {
        throw new Error("Invalid initial refund status");
    }

    if (!reason || !String(reason).trim()) {
        throw new Error("Refund reason is required");
    }

    return sequelize.transaction(async (t) => {
        // Lock the order to prevent concurrent refund operations.
        const order = await OrderTicket.findByPk(orderId, {
            transaction: t,
            lock: t.LOCK.UPDATE
        });

        if (!order || order.status !== "paid") {
            throw new Error("Only paid orders can be refunded");
        }

        // Prevent duplicate refunds for the same incident and order.
        if (incidentId !== null) {
            const existing = await Refund.findOne({
                where: {
                    incident_id: incidentId,
                    order_id: orderId
                },
                transaction: t
            });

            if (existing) {
                throw new Error(
                    "Refund already exists for this incident and order"
                );
            }
        }

        // Fetch and lock the selected tickets.
        const tickets = await Ticket.findAll({
            where: {
                id: { [Op.in]: uniqueIds },
                user_id: order.user_id,
                concert_id: order.concert_id
            },
            include: [{
                model: OrderDetail,
                as: "detail",
                where: { order_id: order.id },
                attributes: ["id", "unit_price"]
            }],
            transaction: t,
            lock: t.LOCK.UPDATE
        });

        if (tickets.length !== uniqueIds.length) {
            throw new Error(
                "Some tickets do not belong to this order"
            );
        }

        // A ticket cannot be refunded twice.
        for (const ticket of tickets) {
            const allowedStatuses = incidentId
                ? ["unused", "used"]
                : ["unused"];

            if (!allowedStatuses.includes(ticket.status)) {
                throw new Error(
                    `Ticket ${ticket.id} is not eligible for a refund`
                );
            }
        }

        // Calculate the refund allocation for each ticket.
        const allocations = tickets.map(ticket => {
            const ticketPrice = Math.round(
                Number(ticket.detail.unit_price)
            );

            const refundAmount = Math.round(
                ticketPrice * percentage / 100
            );

            return {
                ticket,
                amount: refundAmount
            };
        });

        const amount = allocations.reduce(
            (total, item) => total + item.amount,
            0
        );

        // OVO and ShopeePay do not support partial refunds
        // through the existing Midtrans integration.
        const noPartialRefund = ["ovo", "shopeepay"];

        const isPartialOrderRefund =
            amount < Math.round(Number(order.total_price));

        if (
            noPartialRefund.includes(
                String(order.payment_method || "").toLowerCase()
            ) &&
            isPartialOrderRefund
        ) {
            throw new Error(
                "This payment method does not support partial refunds."
            );
        }

        if (
            amount <= 0 ||
            amount > Math.round(Number(order.total_price))
        ) {
            throw new Error("Invalid refund amount");
        }

        // Create the refund record.
        const refund = await Refund.create({
            order_id: order.id,
            incident_id: incidentId,
            source,
            requested_by: userId,
            amount,
            reason: String(reason).trim().slice(0, 255),
            refund_key: `REF-${order.id}-${randomUUID()}`,
            status: initialStatus
        }, { transaction: t });

        // Save the amount allocated to each ticket.
        await RefundTicket.bulkCreate(
            allocations.map(({ ticket, amount }) => ({
                refund_id: refund.id,
                ticket_id: ticket.id,
                amount,
                previous_ticket_status: ticket.status
            })),
            { transaction: t }
        );

        // Reserve the tickets while the refund is processing.
        await Ticket.update(
            { status: "refund_pending" },
            {
                where: {
                    id: { [Op.in]: uniqueIds },
                    status: "unused"
                },
                transaction: t
            }
        );

        return refund;
    });
};


/**
 * Sends an approved refund to Midtrans.
 * The database remains "processing" until the confirmed notification arrives.
 */
export const sendRefundToMidtrans = async (refundId, reviewerId = null) => {
    const refund = await Refund.findByPk(refundId, {
        include: [{
            model: OrderTicket,
            as: "order",
            attributes: ["id", "payment_ref", "total_price", "status"]
        }]
    });

    if (!refund) throw new Error("Refund not found");
    if (refund.status !== "processing") {
        throw new Error("Refund is not ready for processing");
    }
    if (!refund.order?.payment_ref) {
        throw new Error("Original Midtrans payment reference not found");
    }

    try {
        const result = await refundTransaction({
            paymentRef: refund.order.payment_ref,
            refundKey: refund.refund_key,
            amount: refund.amount,
            reason: refund.reason
        });

        await refund.update({
            reviewed_by: reviewerId,
            midtrans_refund_id: result.refund_chargeback_id
                ? String(result.refund_chargeback_id)
                : null,
            processed_at: new Date()
        });

        return refund;
    } catch (err) {
        /*
         * A timeout/network error can happen after Midtrans has received
         * the request. Do NOT automatically release tickets in that case.
         * Keep it processing and reconcile using Midtrans status.
         */
        if (err.httpStatusCode) {
            await sequelize.transaction(async (t) => {
                await refund.update({
                    status: "failed",
                    failure_reason: err.message
                }, { transaction: t });

                const allocations = await RefundTicket.findAll({
                    where: { refund_id: refund.id },
                    attributes: ["ticket_id"],
                    transaction: t
                });

                for (const allocation of allocations) {
                    await Ticket.update(
                        {
                            status: allocation.previous_ticket_status || "unused"
                        },
                        {
                            where: {
                                id: allocation.ticket_id,
                                status: "refund_pending"
                            },
                            transaction: t
                        }
                    );
                }
            });
        }

        throw err;
    }
};

/**
 * Customer can only see refunds belonging to their own order.
 */
export const getCustomerRefunds = (orderId) =>
    Refund.findAll({
        where: { order_id: orderId },
        include: [{
            model: RefundTicket,
            as: "items",
            include: [{
                model: Ticket,
                as: "ticket",
                attributes: ["id", "qr_code", "status"]
            }]
        }],
        order: [["created_at", "DESC"]]
    });

/**
 * Confirm a refund only when Midtrans sends bank_confirmed_at.
 */
export const applyRefundNotification = async (payload) => {
    const notifications = Array.isArray(payload.refunds)
        ? payload.refunds
        : [];

    for (const item of notifications) {
        if (!item.refund_key) continue;

        const refund = await Refund.findOne({
            where: { refund_key: item.refund_key }
        });

        if (!refund || refund.status === "succeeded") continue;

        if (!item.bank_confirmed_at) {
            // Midtrans has sent the first notification, but bank confirmation
            // has not arrived yet.
            continue;
        }

        await sequelize.transaction(async (t) => {
            await refund.update({
                status: "succeeded",
                bank_confirmed_at: new Date(item.bank_confirmed_at),
                midtrans_refund_id: item.refund_chargeback_id
                    ? String(item.refund_chargeback_id)
                    : refund.midtrans_refund_id
            }, { transaction: t });

            const allocations = await RefundTicket.findAll({
                where: { refund_id: refund.id },
                attributes: ["ticket_id", "previous_ticket_status"],
                transaction: t
            });

            await Ticket.update(
                { status: "refunded" },
                {
                    where: {
                        id: allocations.map(x => x.ticket_id),
                        status: "refund_pending"
                    },
                    transaction: t
                }
            );
        });
    }
};

/**
 * Checks Midtrans for pending refunds belonging to an order.
 */
export const syncPendingRefundsForOrder = async (orderId) => {
    try {
        const order = await OrderTicket.findByPk(orderId, {
            attributes: ["id", "payment_ref"]
        });

        if (!order?.payment_ref) return;

        const pendingRefunds = await Refund.count({
            where: {
                order_id: orderId,
                status: "processing"
            }
        });

        if (!pendingRefunds) return;

        // Ask Midtrans for the latest status of the original payment.
        const midtransResult = await getTransactionStatus(order.payment_ref);

        // Only marks refunds successful when the matching refund_key
        // has a bank_confirmed_at timestamp.
        await applyRefundNotification(midtransResult);

    } catch (err) {
        // A temporary Midtrans/API failure should not hide refund history.
        console.error("[Refund status sync]", err.message);
    }
};