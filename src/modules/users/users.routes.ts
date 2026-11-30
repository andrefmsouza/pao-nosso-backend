import { Router } from 'express';
import { parseId } from '../../lib/validation.js';
import { requireUser, userActor } from '../../middleware/auth.js';
import {
    inviteUser,
    inviteUserSchema,
    listUsers,
    resendInvitation,
    updateUser,
    updateUserSchema,
} from './users.service.js';

// The company's team. Users always belong to the caller's company.
export const usersRouter = Router();
usersRouter.use(requireUser({ role: 'admin' }));

usersRouter.get('/', async (_req, res) => {
    res.json({ data: await listUsers(userActor(res)) });
});

usersRouter.post('/', async (req, res) => {
    const user = await inviteUser(userActor(res), inviteUserSchema.parse(req.body));
    res.status(201).location(`/v1/users/${user.id}`).json({ data: user });
});

usersRouter.patch('/:id', async (req, res) => {
    const id = parseId(req.params.id, 'User');
    res.json({ data: await updateUser(userActor(res), id, updateUserSchema.parse(req.body)) });
});

usersRouter.post('/:id/invitation', async (req, res) => {
    await resendInvitation(userActor(res), parseId(req.params.id, 'User'));
    res.status(202).end();
});
