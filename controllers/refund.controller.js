import { Op } from "sequelize";
import { Refund, RefundTicket, OrderDetail, Ticket, OrderTicket, Concert} from "../models/index.js";
import { createRefund, sendRefundToMidtrans, getCustomerRefunds, syncPendingRefundsForOrder } from "../services/refund.service.js";
import { success, error } from "../utils/response.js";

const getOwnedOrder = async (orderId, userId) => {
    return OrderTicket.findOne({
        where: { id: orderId, user_id: userId }
    });
};



// CUSTOMER: submit refund request
export const requestRefund = async (req, res) => {
    try {
        const order = await getOwnedOrder(req.params.id, req.user.id);

        if (!order) return error(res, "Order not found", 404);

        const { ticket_ids, reason } = req.body ?? {};

        if (!reason || !String(reason).trim()) {
            return error(res, "Refund reason is required", 400);
        }

        const refund = await createRefund({
            orderId: order.id,
            ticketIds: ticket_ids,
            userId: req.user.id,
            source: "customer",
            reason
        });

        return success(res, refund, "Refund request submitted", 201);
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// CUSTOMER: view refund history
// CUSTOMER: view refund history + synchronize Midtrans status
export const getMyRefunds = async (req, res) => {
    try {
        const order = await getOwnedOrder(req.params.id, req.user.id);

        if (!order) return error(res, "Order not found", 404);

        // Reconcile with Midtrans before returning the latest records.
        await syncPendingRefundsForOrder(order.id);

        const refunds = await getCustomerRefunds(order.id);

        return success(res, refunds, "Refund history fetched");
    } catch (err) {
        return error(res, err.message, 500);
    }
};

// EO: list refunds for concerts owned by this organizer
export const getOrganizerRefunds = async (req, res) => {
    try {
        const refunds = await Refund.findAll({
            include: [
                {
                    model: OrderTicket,
                    as: "order",
                    required: true,
                    include: [{
                        model: Concert,
                        as: "concert",
                        required: true,
                        where: { created_by: req.user.id },
                        attributes: ["id", "title"]
                    }]
                },
                {
                    model: RefundTicket,
                    as: "items",
                    include: [{
                        model: Ticket,
                        as: "ticket",
                        attributes: ["id", "status", "ticket_tier_id"]
                    }]
                }
            ],
            order: [["created_at", "DESC"]]
        });

        return success(res, refunds, "Refunds fetched");
    } catch (err) {
        return error(res, err.message, 500);
    }
};

// EO: approve a customer request
export const approveRefund = async (req, res) => {
    try {
        const refund = await Refund.findByPk(req.params.id, {
            include: [{
                model: OrderTicket,
                as: "order",
                include: [{
                    model: Concert,
                    as: "concert"
                }]
            }]
        });

        if (!refund) return error(res, "Refund not found", 404);

        if (refund.order.concert.created_by !== req.user.id) {
            return error(res, "You do not own this concert", 403);
        }

        if (refund.status !== "requested") {
            return error(res, "This request has already been reviewed", 409);
        }

        await refund.update({
            status: "processing",
            reviewed_by: req.user.id
        });

        const result = await sendRefundToMidtrans(refund.id, req.user.id);

        return success(res, result, "Refund sent to Midtrans");
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// EO: reject a customer request
export const rejectRefund = async (req, res) => {
    try {
        const refund = await Refund.findByPk(req.params.id, {
            include: [{
                model: OrderTicket,
                as: "order",
                include: [{
                    model: Concert,
                    as: "concert"
                }]
            }]
        });

        if (!refund) return error(res, "Refund not found", 404);

        if (refund.order.concert.created_by !== req.user.id) {
            return error(res, "You do not own this concert", 403);
        }

        if (refund.status !== "requested") {
            return error(res, "This request cannot be rejected", 409);
        }

        const allocations = await RefundTicket.findAll({
            where: { refund_id: refund.id },
            attributes: ["ticket_id"]
        });

        await refund.sequelize.transaction(async (t) => {
            await refund.update({
                status: "rejected",
                reviewed_by: req.user.id
            }, { transaction: t });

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

        return success(res, refund, "Refund request rejected");
    } catch (err) {
        return error(res, err.message, 400);
    }
};

// EO: initiate a refund directly, without customer request
export const organizerRefund = async (req, res) => {
    try {
        const order = await OrderTicket.findByPk(req.params.id, {
            include: [{
                model: Concert,
                as: "concert"
            }]
        });

        if (!order) return error(res, "Order not found", 404);

        if (order.concert.created_by !== req.user.id) {
            return error(res, "You do not own this concert", 403);
        }

        const { ticket_ids, reason } = req.body ?? {};

        if (!reason || !String(reason).trim()) {
            return error(res, "Refund reason is required", 400);
        }

        const refund = await createRefund({
            orderId: order.id,
            ticketIds: ticket_ids,
            userId: req.user.id,
            source: "organizer",
            reason,
            initialStatus: "processing"
        });

        const result = await sendRefundToMidtrans(refund.id, req.user.id);

        return success(res, result, "Organizer refund sent to Midtrans", 201);
    } catch (err) {
        return error(res, err.message, 400);
    }
};

export const refundAllConcertTickets = async (req, res) => {
    try {
        const concert = await Concert.findOne({
            where: {
                id: req.params.id,
                created_by: req.user.id
            }
        });

        if (!concert) return error(res, "Concert not found", 404);
        if (concert.status !== "cancelled") {
            return error(res, "Cancel the concert before starting event-wide refunds", 400);
        }

        const tickets = await Ticket.findAll({
            where: {
                concert_id: concert.id,
                status: "unused"
            },
            include: [{
                model: OrderDetail,
                as: "detail",
                required: true,
                include: [{
                    model: OrderTicket,
                    as: "order",
                    required: true,
                    where: { status: "paid" },
                    attributes: ["id"]
                }]
            }]
        });

        // Group eligible tickets by their original paid order.
        const grouped = new Map();

        for (const ticket of tickets) {
            const orderId = ticket.detail.order.id;

            if (!grouped.has(orderId)) grouped.set(orderId, []);
            grouped.get(orderId).push(ticket.id);
        }

        const results = [];

        for (const [orderId, ticketIds] of grouped) {
            try {
                const refund = await createRefund({
                    orderId,
                    ticketIds,
                    userId: req.user.id,
                    source: "organizer",
                    reason: req.body?.reason || "Concert cancelled by organizer",
                    initialStatus: "processing"
                });

                await sendRefundToMidtrans(refund.id, req.user.id);

                results.push({
                    order_id: orderId,
                    refund_id: refund.id,
                    status: "processing"
                });
            } catch (err) {
                results.push({
                    order_id: orderId,
                    status: "failed",
                    message: err.message
                });
            }
        }

        return success(res, {
            total_orders: grouped.size,
            results
        }, "Event-wide refund processing started");
    } catch (err) {
        return error(res, err.message, 500);
    }
};

export const getRefundableOrderTickets = async (req, res) => {
    try {
        const order = await OrderTicket.findByPk(req.params.id, {
            include: [{
                model: Concert,
                as: "concert"
            }]
        });

        if (!order) return error(res, "Order not found", 404);

        if (order.concert.created_by !== req.user.id) {
            return error(res, "You do not own this concert", 403);
        }

        if (order.status !== "paid") {
            return error(res, "Only paid orders can be refunded", 400);
        }

        const tickets = await Ticket.findAll({
            where: {
                concert_id: order.concert_id,
                user_id: order.user_id,
                status: "unused"
            },
            include: [{
                model: OrderDetail,
                as: "detail",
                required: true,
                where: { order_id: order.id },
                attributes: ["id", "unit_price"],
                include: [{
                    model: TicketTier,
                    as: "tier",
                    attributes: ["name"]
                }]
            }],
            attributes: ["id", "status"]
        });

        return success(res, tickets.map(ticket => ({
            id: ticket.id,
            status: ticket.status,
            price: Number(ticket.detail.unit_price),
            tier_name: ticket.detail.tier?.name ?? "Ticket"
        })), "Refundable tickets fetched");
    } catch (err) {
        return error(res, err.message, 500);
    }
};