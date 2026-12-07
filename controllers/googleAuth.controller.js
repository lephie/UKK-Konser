// Google login for Expo Go: the browser talks to this server, the server talks to Google.
//   app -> GET /auth/google/mobile -> Google -> GET /auth/google/callback -> back to app with a one-time code
//   app -> POST /auth/google/exchange { code, verifier } -> JWT
import { createHash, randomBytes } from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { User } from '../models/index.js';
import authService from '../services/auth.service.js';
import { verifyGoogleIdToken, findOrCreateGoogleUser } from '../services/googleAuth.service.js';
import { success, error } from '../utils/response.js';

// one-time codes live in memory for 2 minutes (fine for a single server)
const codes = new Map();
const CODE_TTL = 2 * 60 * 1000;

const stateSecret = () => `${process.env.JWT_SECRET}:google-state`;

const oauthClient = () => new OAuth2Client({
    clientId: (process.env.GOOGLE_CLIENT_ID || '').split(',')[0].trim(),
    clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    redirectUri: process.env.GOOGLE_CALLBACK_URL
});

// exact match only, otherwise anyone could send the login result to their own app
const isAllowedRedirect = (uri) =>
    (process.env.MOBILE_REDIRECT_URIS || '').split(',').map((u) => u.trim()).filter(Boolean).includes(uri);

const backToApp = (res, redirect, params) =>
    res.redirect(`${redirect}${redirect.includes('?') ? '&' : '?'}${new URLSearchParams(params)}`);

export const googleMobileStart = (req, res) => {
    const redirect = String(req.query.redirect || '');
    const challenge = String(req.query.challenge || '');

    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_CALLBACK_URL) {
        return error(res, 'Google login is not configured on the server', 500);
    }
    if (!isAllowedRedirect(redirect)) {
        console.log('Rejected redirect. If this is your app, add it to MOBILE_REDIRECT_URIS:', redirect);
        return error(res, 'Redirect URI is not allowed', 400);
    }
    if (!/^[a-f0-9]{64}$/.test(challenge)) return error(res, 'Invalid challenge', 400);

    const state = jwt.sign({ redirect, challenge }, stateSecret(), { expiresIn: '10m' });

    return res.redirect(oauthClient().generateAuthUrl({
        scope: ['openid', 'email', 'profile'],
        prompt: 'select_account',
        state
    }));
};

export const googleCallback = async (req, res) => {
    let state;
    try {
        state = jwt.verify(String(req.query.state || ''), stateSecret());
    } catch {
        return error(res, 'Login expired, please try again from the app', 400);
    }

    if (req.query.error || !req.query.code) {
        return backToApp(res, state.redirect, { error: 'Login Google dibatalkan' });
    }

    try {
        const { tokens } = await oauthClient().getToken(String(req.query.code));
        const profile = await verifyGoogleIdToken(tokens.id_token);
        const user = await findOrCreateGoogleUser(profile);
        if (!user.is_active) return backToApp(res, state.redirect, { error: 'Account deactivated' });

        for (const [key, value] of codes) if (value.expires < Date.now()) codes.delete(key);

        const code = randomBytes(32).toString('hex');
        codes.set(code, { userId: user.id, challenge: state.challenge, expires: Date.now() + CODE_TTL });

        return backToApp(res, state.redirect, { code });
    } catch (err) {
        console.log('Google callback error:', err.message);
        return backToApp(res, state.redirect, { error: err.status ? err.message : 'Login Google gagal' });
    }
};

export const googleExchange = async (req, res) => {
    try {
        const { code, verifier } = req.body ?? {};
        const entry = codes.get(String(code));
        codes.delete(String(code)); // single use

        const hash = createHash('sha256').update(String(verifier)).digest('hex');
        if (!entry || entry.expires < Date.now() || entry.challenge !== hash) {
            return error(res, 'Invalid or expired login code', 401);
        }

        const user = await User.findByPk(entry.userId);
        if (!user || !user.is_active) return error(res, 'Account deactivated', 403);

        const token = authService.generateToken({ id: user.id, role: user.role });

        return success(res, {
            token, id: user.id, role: user.role, name: user.name,
            email: user.email, phone: user.phone
        }, 'Login successful');
    } catch (err) {
        return error(res, err.message, 500);
    }
};
