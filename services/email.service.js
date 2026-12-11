import nodemailer from 'nodemailer';

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT) || 465,
    secure: process.env.SMTP_SECURE !== 'false',
    auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS
    }
});

export const sendEOCredentials = async ({ email, password }) => {
    const loginUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/login`;

    return transporter.sendMail({
        from: `"Concert Ticketing" <${process.env.SMTP_USER}>`,
        to: email,
        subject: 'Your Event Organizer Account Has Been Approved',
        text: `
Your Event Organizer registration has been approved!

You can now log in using these credentials:

Email: ${email}
Temporary password: ${password}

Login here: ${loginUrl}

Please log in and change your password immediately.

If you did not submit this application, please contact the administrator.
        `,
        html: `
            <h2>Your EO account is ready!</h2>
            <p>Your Event Organizer registration has been approved.</p>
            <p><strong>Email:</strong> ${email}</p>
            <p><strong>Temporary password:</strong> ${password}</p>
            <p>
                <a href="${loginUrl}">Log in to your account</a>
            </p>
            <p>Please change your password after logging in.</p>
        `
    });
};