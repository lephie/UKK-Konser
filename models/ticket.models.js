import { DataTypes } from 'sequelize';
import sequelize from  '../config/database.js';

const Ticket = sequelize.define('Ticket', {
  id: {
    type: DataTypes.INTEGER,
    primaryKey: true,
    autoIncrement: true
  },
  order_detail_id: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  user_id: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  concert_id: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  ticket_tier_id: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  qr_code: {
    type: DataTypes.STRING(200),
    allowNull: true
  },
  status: {
    type: DataTypes.ENUM( "used", "unused", "cancelled", "refund_pending", "refunded" ),
    allowNull: false,
    defaultValue: "unused"
  },
  check_in_at: {
    type: DataTypes.DATE,
    allowNull: true
  },
  checked_in_by: {
    type: DataTypes.INTEGER,
    allowNull: true  // this is the gate staff user id
  }
}, {
  tableName: 'ticket',
  timestamps: false  // your SQL has no timestamps on this table
});

export default Ticket;