import { OAuth2Client } from "google-auth-library";
import HttpError from "../utils/HttpError.js";

const allowedClientIds = () =>
    (process.env.GOOGLE_CLIENT_ID || '').split(',').map((id) => id.trim()).filter(Boolean);

const client = new OAuth2Client();

export const verifyGoogleIdToken = async (idToken) => {
   const audience = allowedClientIds();

   if(!audience.length) throw new HttpError(500, 'GOOGLE_CLIENT_ID is missing on server side');

   let payload ;
   try {
        const ticket = await client.verifyIdToken({ idToken, audience });
        payload = ticket.getPayload();
   } catch (err) {
    console.log('Google token error: ', err.message);
    throw new HttpError(401, 'Invalid or expired Google token')
   }

   if(!payload?.sub || !payload.email || payload.email_verified !== true) {
        throw new HttpError(401, 'Google account email is not verified');
   }

   const email = payload.email.toLowerCase();
    return {
        googleId: payload.sub,
        email,
        authoritative: email.endsWith('@gmail.com') || Boolean(payload.hd),
        name: String(payload.name || email.split('@')[0]).slice(0, 100),
        avatarUrl: payload.picture && payload.picture.length <= 500 ? payload.picture : null
    };
}


export const findOrCreateGoogleUser = async ({ googleId, email, authoritative, name, avatarUrl }) => {
    // 1. already used Google before
    const linked = await User.findOne({ where: { google_id: googleId } });
    if (linked) return linked;

    // 2. same email already registered -> link it
    const existing = await User.findOne({ where: { email } });
    if (existing) {
        if (!authoritative || existing.google_id) {
            throw new HttpError(409, 'Email already registered, please login with your password');
        }
        const values = { google_id: googleId, avatar_url: existing.avatar_url || avatarUrl };

        // /register never verifies email, so whoever set this password may not own the address.
        // Remove it for buyer accounts. EO / superadmin accounts are made by the admin, so keep theirs.
        if (existing.role === 'user') {
            values.password = null;
            values.auth_provider = 'google';
        }
        return existing.update(values);
    }

  // 3. Otherwise create a new buyer account with role = 'user'
    return User.create({
        name,
        email,
        password: null,
        google_id: googleId,
        auth_provider: 'google',
        avatar_url: avatarUrl,
        role: 'user'
    })
}
