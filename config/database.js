import dotenv from 'dotenv';
import { Sequelize } from 'sequelize';

dotenv.config();

const sequelize = new Sequelize(
    
    process.env.DB_NAME,
    process.env.DB_USER,
    process.env.DB_PASSWORD,
 
    {
        host : process.env.DB_HOST,
        dialect : 'mysql',
        logging : false, // bisa console.log buat ap? gtw
        timezone: '+07:00',
})

export default sequelize;