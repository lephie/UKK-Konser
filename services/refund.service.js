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
    initialStatus = "requested"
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

    return sequelize.transaction(async (t) => {
        const order = await OrderTicket.findByPk(orderId, {
            transaction: t,
            lock: t.LOCK.UPDATE
        });

        if (!order || order.status !== "paid") {
            throw new Error("Only paid orders can be refunded");
        }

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
            throw new Error("Some tickets do not belong to this order");
        }

        for (const ticket of tickets) {
            if (ticket.status !== "unused") {
                throw new Error(
                    `Ticket ${ticket.id} is not eligible for a refund`
                );
            }
        }

        const amount = tickets.reduce(
            (total, ticket) => total + money(ticket.detail.unit_price),
            0
        );

        const noPartialRefund = ["ovo", "shopeepay"];

        if (
            noPartialRefund.includes(
                String(order.payment_method || "").toLowerCase()
            ) &&
            amount < money(order.total_price)
        ) {
            throw new Error(
                "This payment method does not support partial refunds. Select all tickets from this order."
            );
        }

        if (amount <= 0 || amount > money(order.total_price)) {
            throw new Error("Invalid refund amount");
        }

        const refund = await Refund.create({
            order_id: order.id,
            source,
            requested_by: userId,
            amount,
            reason: String(reason).trim().slice(0, 255),
            refund_key: `REF-${order.id}-${randomUUID()}`,
            status: initialStatus
        }, { transaction: t });

        await RefundTicket.bulkCreate(
            tickets.map(ticket => ({
                refund_id: refund.id,
                ticket_id: ticket.id,
                amount: money(ticket.detail.unit_price)
            })),
            { transaction: t }
        );

        await Ticket.update(
            { status: "refund_pending" },
            {
                where: { id: { [Op.in]: uniqueIds }, status: "unused" },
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

                await Ticket.update(
                    { status: "unused" },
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
                attributes: ["ticket_id"],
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