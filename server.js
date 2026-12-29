const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e7 });

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

let users = {};
let onlineSockets = {};
let messages = {};

function getRoomId(e1, e2) {
    return [e1, e2].sort().join('_');
}

app.post('/api/signup', (req, res) => {
    const { name, email, password } = req.body;
    const cleanEmail = email.toLowerCase().trim();
    if (users[cleanEmail]) return res.json({ ok: false, msg: 'এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা আছে!' });
    users[cleanEmail] = {
        name,
        email: cleanEmail,
        password,
        avatar: `https://ui-avatars.com{encodeURIComponent(name)}&background=0084ff&color=fff`
    };
    res.json({ ok: true, user: users[cleanEmail] });
});

app.post('/api/login', (req, res) => {
    const { email, password } = req.body;
    const cleanEmail = email.toLowerCase().trim();
    const user = users[cleanEmail];
    if (!user || user.password !== password) {
        return res.json({ ok: false, msg: 'ইমেইল বা পাসওয়ার্ড ভুল হয়েছে!' });
    }
    res.json({ ok: true, user });
});

app.post('/api/reset', (req, res) => {
    const { email, newPassword } = req.body;
    const cleanEmail = email.toLowerCase().trim();
    if (!users[cleanEmail]) return res.json({ ok: false, msg: 'এই ইমেইলে কোনো অ্যাকাউন্ট নেই!' });
    users[cleanEmail].password = newPassword;
    res.json({ ok: true, msg: 'পাসওয়ার্ড পরিবর্তন হয়েছে!' });
});

io.on('connection', (socket) => {
    socket.on('user_online', (email) => {
        onlineSockets[socket.id] = email;
        broadcastUsers();
    });

    socket.on('update_profile', ({ email, name, avatar }) => {
        if (users[email]) {
            if (name) users[email].name = name;
            if (avatar) users[email].avatar = avatar;
            broadcastUsers();
        }
    });

    socket.on('get_messages', ({ from, to }) => {
        const room = getRoomId(from, to);
        socket.emit('load_messages', { withUser: to, msgs: messages[room] || [] });
    });

    socket.on('send_message', (data) => {
        const room = getRoomId(data.from, data.to);
        if (!messages[room]) messages[room] = [];
        messages[room].push(data);
        io.emit('new_message', data);
    });

    socket.on('typing', (data) => {
        io.emit('user_typing', data);
    });

    socket.on('message_seen', ({ from, to }) => {
        const room = getRoomId(from, to);
        if (messages[room]) {
            messages[room].forEach(m => { if (m.from === to) m.status = 'seen'; });
            io.emit('update_seen', { from, to });
        }
    });

    socket.on('react_message', ({ from, to, msgId, emoji }) => {
        const room = getRoomId(from, to);
        const msg = (messages[room] || []).find(m => m.id === msgId);
        if (msg) {
            msg.react = msg.react === emoji ? '' : emoji;
            io.emit('update_message', { from, to, msg });
        }
    });

    socket.on('unsend_message', ({ from, to, msgId }) => {
        const room = getRoomId(from, to);
        const msg = (messages[room] || []).find(m => m.id === msgId);
        if (msg) {
            msg.unsent = true;
            io.emit('update_message', { from, to, msg });
        }
    });

    socket.on('disconnect', () => {
        delete onlineSockets[socket.id];
        broadcastUsers();
    });
});

function broadcastUsers() {
    const onlineEmails = new Set(Object.values(onlineSockets));
    const list = Object.values(users).map(u => ({
        name: u.name,
        email: u.email,
        avatar: u.avatar,
        online: onlineEmails.has(u.email)
    }));
    io.emit('users_list', list);
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
