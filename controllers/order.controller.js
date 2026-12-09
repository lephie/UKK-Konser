import { Op } from "sequelize";
import config from '../config/env.js';
import { sequelize, Concert, TicketTier, OrderTicket, OrderDetail, ConcertSettlement } from "../models/index.js";
import { toPositiveInt } from "../utils/validate.js";
import {success, error} from '../utils/response.js';
import HttpError from "../utils/HttpError.js";
import { getPagination, paginated } from "../utils/pagination.js";
import { cancelTransactions } from "../services/payment.service.js";

const orderInclude = [{
    model: OrderDetail,
    as: 'details',
    include: [{model: TicketTier, as: 'tier', attributes: ['id', 'name']}]
},
{ model: Concert, as: 'concert', attributes: ['id', 'title', 'date', 'venue', 'location', 'status']}
];

export const withTimer = (order) =>{
    const o = order.toJSON();
    o.seconds_left = o.status === 'pending'
    ? Math.max(0, Math.floor((new Date(o.expires_at) - Date.now()) / 1000))
    : 0
    return o;
}

export const createOrder = async (req, res) => {
    try {
        const {concert_id, items} = req.body ?? {};

        const concertId = toPositiveInt(concert_id);
        if(!concertId) return error(res, 'concert_id is required', 400);
        if(!Array.isArray(items) || items.length === 0) return error(res, 'items must be non empty array', 400);
        
        const wanted = new Map();
        for(const item of items) {
            const tierId = toPositiveInt(item?.ticket_tier_id);
            const qty = toPositiveInt(item?.quantity);
            if(!tierId || !qty) {
            return error(res, 'Each item needs a valid ticket_tier_id and a quantity (whole number, at least 1)', 400);
            }
            wanted.set(tierId, (wanted.get(tierId) || 0) + qty)
        }

        const totalQty = [...wanted.values()].reduce((a, b) => a+b, 0);
        if(totalQty > config.order.maxTicketsPerOrder) {
            return error(res, `You can bu only ${config.order.maxTicketsPerOrder} tickets per order`, 400)
        }

        const created = await sequelize.transaction(async (t) => {
            const concert = await Concert.findByPk(concertId, { transaction: t, lock: t.LOCK.UPDATE });
            if(!concert || concert.status !== 'published') throw new HttpError(404, 'Concert not found or not on sale');
            if(new Date(concert.date) <= new Date()) throw new HttpError(400, 'This concert already started or finished');

            const settlement = await ConcertSettlement.findOne({ where: { concert_id: concertId }, transaction: t });

            if (settlement) { throw new HttpError( 400, 'This concert has finished and ticket sales are closed' ); }
            
            const now = new Date();
            const openOrders = await OrderTicket.count({
                where: {user_id: req.user.id, status: 'pending', expires_at: {[Op.gt]: now}},
                transaction: t
            });
            if(openOrders >= config.order.maxPendingOrders) {
                throw new HttpError(400, 'You have to many unpaid orders, pay or cancel the unpaid one first');
            }

            const tierId = [...wanted.keys()].sort((a, b) => a-b);
            const tiers = await TicketTier.findAll({
                where: {id: tierId, concert_id: concertId},
                order: [['id', 'ASC']],
                lock: t.LOCK.UPDATE,
                transaction: t
            });
            if(tiers.length !== tierId.length) {
                throw new HttpError(400, 'Some ticket do not belong to this concert')
            }
            let total = 0;
            const lines = [];
            for (const tier of tiers) {
                const qty = wanted.get(tier.id);

                if (tier.sale_start && new Date(tier.sale_start) > now) {
                    throw new HttpError(400, `Sales for "${tier.name}" have not started yet`);
                }
                if (tier.sale_end && new Date(tier.sale_end) < now) {
                    throw new HttpError(400, `Sales for "${tier.name}" have ended`);
                }
                if (tier.quota - tier.sold < qty) {
                    throw new HttpError(409, `Not enough "${tier.name}" tickets left (${Math.max(tier.quota - tier.sold, 0)} available)`);
                }

                const subtotal = tier.price * qty;
                total += subtotal;
                lines.push({ tier, qty, subtotal });
            }

            // the hold
            for (const line of lines) {
                await line.tier.update({ sold: line.tier.sold + line.qty }, { transaction: t });
            }

            const order = await OrderTicket.create({
                user_id: req.user.id,
                concert_id: concertId,
                status: 'pending',
                total_price: total,
                expires_at: new Date(Date.now() + config.order.expiryMinutes * 60 * 1000)
            }, { transaction: t });

            await OrderDetail.bulkCreate(lines.map((l) => ({
                order_id: order.id,
                ticket_tier_id: l.tier.id,
                quantity: l.qty,
                unit_price: l.tier.price,
                subtotal: l.subtotal
            })), { transaction: t });

            return order;
        })
        const order = await OrderTicket.findByPk(created.id, { include: orderInclude });
        return success(res, withTimer(order), 'Order created, please pay before it expires', 201);
    } catch (err) {
     return error(res, err.message, err.status || 500);
    }
} 

// export const getMyOrders = async (req, res) => {
//     try {
//         const {page, limit, offset} = getPagination(req, query)
//         const where = {user_id: req.user.id};
//         if(req.query.status){
//              where.status = req.query.status};
//         const {rows, count} = await OrderTicket.findAndCountAll({
//             where, 
//             include: orderInclude,
//             order: [['created_at', 'DESC']],
//             distinct: true,
//             limit,
//             offset
//         });

//         const mappedRows = rows.map(withTimer);
//         const result = paginated(
//             mappedRows,
//             count,
//             page,
//             limit
//         );

//        return success(res, result, 'Orders fetched');
//     } catch (err) {
//             console.error("GET MY ORDERS ERROR:", err);
//         return error(res, err.message, 500)
//     }
// }


export const getMyOrders = async (req, res) => {
    try {
        // 1. Get pagination parameters
        const { page, limit, offset } = getPagination(req.query);

        // 2. Filter orders belonging to the logged-in user
        const where = { user_id: req.user.id };

        // 3. Apply optional status filter
        if (req.query.status) {
            where.status = req.query.status;
        }

        // 4. Retrieve orders from database
        const { rows, count } = await OrderTicket.findAndCountAll({
            where,
            include: orderInclude,
            order: [['created_at', 'DESC']],
            distinct: true,
            limit,
            offset
        });

        // 5. Map orders and add timer information
        const mappedRows = rows.map(withTimer);

        // 6. Construct paginated response
        const result = paginated(
            mappedRows,
            count,
            page,
            limit
        );

        return success(res, result, 'Orders fetched');

    } catch (err) {
        console.error('GET MY ORDERS ERROR:', err);

        return error(res, err.message, 500);
    }
};


export const getOrderById = async (req, res) => {
    return success(res, withTimer(req.order), 'Order Fetched')
}

export const cancelOrder = async (req, res) => {
    try {
        const order = req.order;
        if(order.status !== 'pending') return error(res, `Order is already ${order.status}`, 400);

        await cancelPendingOrder(order.id);

        if(order.payment_ref){
            try {
                await cancelTransactions(order.payment_ref);
            } catch (err) {
                // someone said nothing to cancel in midtrans
            }
        }

        const fresh = await OrderTicket.findByPk(order.id, {include: orderInclude});
        return success(res, withTimer(fresh), 'Order Cancelled')
    } catch (err) {
        return error(res, err.message, 500)
    }
}