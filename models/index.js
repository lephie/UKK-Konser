import sequelize from "../config/database.js";
import Ticket from "./ticket.models.js";
import TicketTier from "./ticket-tier.models.js";
import OrderTicket from "./order-ticket.models.js";
import OrderDetail from "./order-detail.models.js";
import Notification from "./notification.models.js";
import User from "./users.models.js";
import Concert from "./concert.models.js";
import Refund from "./refund.models.js";
import RefundTicket from "./refund-ticket.models.js";
import ConcertSettlement from "./settlement.models.js";
import EOApplication from './eo-applications.models.js';
import ConcertIncident from "./concert-incident.models.js";


// user
User.hasMany(Concert,      { foreignKey: 'created_by', as: 'concerts' });
User.hasMany(OrderTicket,  { foreignKey: 'user_id',    as: 'orders' });
User.hasMany(Ticket,       { foreignKey: 'user_id',    as: 'tickets' });
User.hasMany(Notification, { foreignKey: 'user_id',    as: 'notifications' });
User.hasMany(ConcertSettlement, {foreignKey: "eo_id", as: "settlements"})

// concert
Concert.belongsTo(User,     { foreignKey: 'created_by', as: 'organizer' });
Concert.hasMany(TicketTier, { foreignKey: 'concert_id', as: 'tiers' });
Concert.hasMany(OrderTicket,{ foreignKey: 'concert_id', as: 'orders' });
Concert.hasMany(Ticket,     { foreignKey: 'concert_id', as: 'tickets' });
Concert.hasOne(ConcertSettlement, {foreignKey: "concert_id", as: 'settlement'})

// ticket tier
TicketTier.belongsTo(Concert,    { foreignKey: 'concert_id',     as: 'concert' });
TicketTier.hasMany(OrderDetail,  { foreignKey: 'ticket_tier_id', as: 'orderDetails' });
TicketTier.hasMany(Ticket,       { foreignKey: 'ticket_tier_id', as: 'tickets' });

// order ticket
OrderTicket.belongsTo(User,      { foreignKey: 'user_id',    as: 'user' });
OrderTicket.belongsTo(Concert,   { foreignKey: 'concert_id', as: 'concert' });
OrderTicket.hasMany(OrderDetail, { foreignKey: 'order_id',   as: 'details' });
OrderTicket.hasMany(Refund,       { foreignKey: "order_id", as: "refunds"}); // refund new

// order detail
OrderDetail.belongsTo(OrderTicket, { foreignKey: 'order_id',        as: 'order' });
OrderDetail.belongsTo(TicketTier,  { foreignKey: 'ticket_tier_id', as: 'tier' });
OrderDetail.hasMany(Ticket,        { foreignKey: 'order_detail_id', as: 'tickets' });

// ticket
Ticket.belongsTo(OrderDetail, { foreignKey: 'order_detail_id', as: 'detail' });
Ticket.belongsTo(User,        { foreignKey: 'user_id',         as: 'owner' });
Ticket.belongsTo(User,        { foreignKey: 'checked_in_by',   as: 'checkedInBy' });
Ticket.belongsTo(Concert,     { foreignKey: 'concert_id',      as: 'concert' });
Ticket.belongsTo(TicketTier,  { foreignKey: 'ticket_tier_id',  as: 'tier' });
Ticket.hasOne(RefundTicket,     { foreignKey: "ticket_id", as: "refundAllocation" });

// notification
Notification.belongsTo(User, { foreignKey: 'user_id', as: 'user' });


// refund new
Refund.belongsTo(OrderTicket,   { foreignKey: "order_id", as: "order" });
Refund.belongsTo(User,          { foreignKey: "requested_by", as: "requester" });
Refund.belongsTo(User,          { foreignKey: "reviewed_by", as: "reviewer" });
Refund.hasMany(RefundTicket,    { foreignKey: "refund_id", as: "items" });

RefundTicket.belongsTo(Refund,  { foreignKey: "refund_id", as: "refund" });
RefundTicket.belongsTo(Ticket,  { foreignKey: "ticket_id", as: "ticket" });

// new concert settlement
ConcertSettlement.belongsTo(Concert, {foreignKey: "concert_id", as: "concert"})
ConcertSettlement.belongsTo(User,    {foreignKey: "eo_id", as: "organizer"})
ConcertSettlement.belongsTo(User,    {foreignKey: "approved_by", as: "approver"})

// new eo app
EOApplication.belongsTo(User, {
    foreignKey: 'reviewed_by',
    as: 'reviewer'
});

EOApplication.belongsTo(User, {
    foreignKey: 'user_id',
    as: 'organizer'
});

// new concert incident
Concert.hasMany(ConcertIncident, {
    foreignKey: "concert_id",
    as: "incidents"
});

ConcertIncident.belongsTo(Concert, {
    foreignKey: "concert_id",
    as: "concert"
});

ConcertIncident.belongsTo(User, {
    foreignKey: "initiated_by",
    as: "initiator"
});

Refund.belongsTo(ConcertIncident, {
    foreignKey: "incident_id",
    as: "incident"
});

ConcertIncident.hasMany(Refund, {
    foreignKey: "incident_id",
    as: "refunds"
});

export {
  sequelize,
  User,
  Concert,
  TicketTier,
  OrderTicket,
  OrderDetail,
  Ticket,
  Notification,
  Refund,
  RefundTicket,
  ConcertSettlement,
  EOApplication,
  ConcertIncident
};

export default {
  sequelize,
  User,
  Concert,
  TicketTier,
  OrderTicket,
  OrderDetail,
  Ticket,
  Notification,
  Refund,
  RefundTicket,
  ConcertSettlement,
  EOApplication,
  ConcertIncident
};