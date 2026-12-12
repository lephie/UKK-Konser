import { DataTypes } from "sequelize";
import sequelize from "../config/database.js";

const RefundTicket = sequelize.define("RefundTicket", {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    refund_id: {
        type: DataTypes.INTEGER,
        allowNull: false
    },
    ticket_id: {
        type: DataTypes.INTEGER,
        allowNull: false,
        unique: true
    },
    amount: {
        type: DataTypes.DECIMAL(12, 2),
        allowNull: false
    },
    previous_ticket_status: {
        type: DataTypes.ENUM("unused", "used"),
        allowNull: true
    },
}, {
    tableName: "refund_ticket",
    timestamps: false
});

export default RefundTicket;