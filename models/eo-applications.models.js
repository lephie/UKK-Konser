import { DataTypes } from 'sequelize';
import sequelize from '../config/database.js';

const EOApplication = sequelize.define('EOApplication', {
    id: {
        type: DataTypes.INTEGER,
        primaryKey: true,
        autoIncrement: true
    },
    email: {
        type: DataTypes.STRING(150),
        allowNull: false,
        unique: true
    },
    status: {
        type: DataTypes.ENUM('pending', 'approved', 'rejected'),
        allowNull: false,
        defaultValue: 'pending'
    },
    reviewed_by: {
        type: DataTypes.INTEGER,
        allowNull: true
    },
    reviewed_at: {
        type: DataTypes.DATE,
        allowNull: true
    },
    user_id: {
        type: DataTypes.INTEGER,
        allowNull: true
    }
}, {
    tableName: 'eo_applications',
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
});

export default EOApplication;