require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cors = require('cors');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*", methods: ["GET", "POST"] } });

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const uploadDir = path.join(__dirname, 'public/uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => cb(null, Date.now() + '-' + Math.round(Math.random() * 1E9) + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

const MONGO_URI = process.env.MONGO_URI || "YOUR_MONGO_URI";
mongoose.connect(MONGO_URI).then(() => console.log('MongoDB Connected!')).catch(err => console.error(err));

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  contact: { type: String, required: true, unique: true }, // Phone or Email
  password: { type: String, required: true },
  friends: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  sentRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', userSchema);

const groupSchema = new mongoose.Schema({
  name: { type: String, required: true },
  admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdAt: { type: Date, default: Date.now }
});
const Group = mongoose.model('Group', groupSchema);

const messageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', default: null },
  text: { type: String, default: '' },
  mediaUrl: { type: String, default: '' },
  mediaType: { type: String, enum: ['none', 'image', 'video', 'audio'], default: 'none' },
  reactions: [{ userId: String, emoji: String }],
  isDeleted: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "hr123456";

app.post('/api/register', async (req, res) => {
  try {
    const { name, contact, password } = req.body;
    if (!name || !contact || !password) return res.status(400).json({ error: 'All fields are required!' });
    const cleanContact = contact.trim().toLowerCase();
    const exists = await User.findOne({ contact: cleanContact });
    if (exists) return res.status(400).json({ error: 'Account already exists with this Email or Phone!' });
    const user = await User.create({ name: name.trim(), contact: cleanContact, password });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { contact, password } = req.body;
    const cleanContact = contact.trim().toLowerCase();
    const user = await User.findOne({ contact: cleanContact, password })
      .populate('friends', 'name contact')
      .populate('friendRequests', 'name contact')
      .populate('sentRequests', 'name contact');
    if (!user) return res.status(401).json({ error: 'Invalid Email/Phone or Password!' });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: 'Login failed' });
  }
});
app.get('/api/user/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .populate('friends', 'name contact')
      .populate('friendRequests', 'name contact')
      .populate('sentRequests', 'name contact');
    if (!user) return res.status(404).json({ error: 'User not found' });
    const groups = await Group.find({ members: req.params.id }).populate('members', 'name contact');
    res.json({ user, groups });
  } catch (err) { res.status(500).json({ error: 'Failed to load user' }); }
});

app.get('/api/search', async (req, res) => {
  try {
    const { q, currentUserId } = req.query;
    if (!q || !q.trim()) return res.json([]);
    const users = await User.find({
      _id: { $ne: currentUserId },
      $or: [
        { name: { $regex: q.trim(), $options: 'i' } },
        { contact: { $regex: q.trim(), $options: 'i' } }
      ]
    }).select('name contact');
    res.json(users);
  } catch (err) { res.status(500).json({ error: 'Search failed' }); }
});

app.post('/api/friend-request/send', async (req, res) => {
  try {
    const { fromId, toId } = req.body;
    const sender = await User.findById(fromId);
    const receiver = await User.findById(toId);
    if (!sender || !receiver) return res.status(404).json({ error: 'User not found' });
    if (!receiver.friendRequests.includes(fromId)) {
      receiver.friendRequests.push(fromId);
      sender.sentRequests.push(toId);
      await receiver.save(); await sender.save();
    }
    io.to(toId).emit('request_update');
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Failed to send request' }); }
});

app.post('/api/friend-request/respond', async (req, res) => {
  try {
    const { userId, requesterId, action } = req.body;
    const user = await User.findById(userId);
    const requester = await User.findById(requesterId);
    user.friendRequests = user.friendRequests.filter(id => id.toString() !== requesterId);
    requester.sentRequests = requester.sentRequests.filter(id => id.toString() !== userId);
    if (action === 'accept') {
      if (!user.friends.includes(requesterId)) user.friends.push(requesterId);
      if (!requester.friends.includes(userId)) requester.friends.push(userId);
    }
    await user.save(); await requester.save();
    io.to(requesterId).emit('request_update'); io.to(userId).emit('request_update');
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Action failed' }); }
});

app.post('/api/groups/create', async (req, res) => {
  try {
    const { name, adminId, memberIds } = req.body;
    const allMembers = Array.from(new Set([adminId, ...memberIds]));
    const group = await Group.create({ name, admin: adminId, members: allMembers });
    allMembers.forEach(mId => io.to(mId.toString()).emit('request_update'));
    res.json({ success: true, group });
  } catch (err) { res.status(500).json({ error: 'Group creation failed' }); }
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  res.json({ success: true, url: `/uploads/${req.file.filename}` });
});

app.get('/api/messages', async (req, res) => {
  try {
    const { userId, peerId, groupId } = req.query;
    const query = (groupId && groupId !== 'null')
      ? { groupId }
      : { groupId: null, $or: [{ sender: userId, receiver: peerId }, { sender: peerId, receiver: userId }] };
    const messages = await Message.find(query).populate('sender', 'name').sort({ createdAt: 1 });
    res.json(messages);
  } catch (err) { res.status(500).json({ error: 'Failed to load messages' }); }
});

app.post('/api/messages/delete', async (req, res) => {
  try {
    const { messageId, userId } = req.body;
    const msg = await Message.findById(messageId);
    if (!msg || msg.sender.toString() !== userId) return res.status(403).json({ error: 'Unauthorized' });
    if (msg.mediaUrl) {
      const fp = path.join(__dirname, 'public', msg.mediaUrl);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
    }
    msg.isDeleted = true; msg.text = 'This message was deleted'; msg.mediaUrl = ''; msg.mediaType = 'none';
    await msg.save();
    if (msg.groupId) io.to(msg.groupId.toString()).emit('message_deleted', { messageId });
    else { io.to(msg.receiver.toString()).emit('message_deleted', { messageId }); io.to(msg.sender.toString()).emit('message_deleted', { messageId }); }
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Delete failed' }); }
});

// Admin APIs
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_USER && password === ADMIN_PASS) res.json({ success: true, token: "HR_ADMIN_2026" });
  else res.status(401).json({ error: 'Invalid Admin Credentials!' });
});

app.get('/api/admin/dashboard', async (req, res) => {
  try {
    const users = await User.find().sort({ createdAt: -1 });
    res.json({
      users,
      stats: {
        totalUsers: users.length,
        onlineUsers: onlineUsers.size,
        totalMessages: await Message.countDocuments(),
        totalGroups: await Group.countDocuments()
      }
    });
  } catch (err) { res.status(500).json({ error: 'Dashboard error' }); }
});

app.put('/api/admin/user/:id', async (req, res) => {
  try {
    const { name, contact, password } = req.body;
    const user = await User.findByIdAndUpdate(req.params.id, { name, contact: contact.trim().toLowerCase(), password }, { new: true });
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: 'Update failed (Contact may already exist)' }); }
});

app.delete('/api/admin/user/:id', async (req, res) => {
  try {
    const uid = req.params.id;
    await User.findByIdAndDelete(uid);
    await User.updateMany({}, { $pull: { friends: uid, friendRequests: uid, sentRequests: uid } });
    await Message.deleteMany({ $or: [{ sender: uid }, { receiver: uid }] });
    io.to(uid).emit('force_logout');
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Delete failed' }); }
});

const onlineUsers = new Map();
io.on('connection', (socket) => {
  socket.on('join', (uid) => { socket.join(uid); onlineUsers.set(uid, socket.id); io.emit('online_users', Array.from(onlineUsers.keys())); });
  socket.on('join_group', (gid) => socket.join(gid));
  socket.on('send_message', async (data) => {
    const { sender, receiver, groupId, text, mediaUrl, mediaType } = data;
    const msg = await Message.create({ sender, receiver: groupId ? null : receiver, groupId: groupId || null, text: text || '', mediaUrl: mediaUrl || '', mediaType: mediaType || 'none' });
    const pop = await Message.findById(msg._id).populate('sender', 'name');
    if (groupId) io.to(groupId).emit('receive_message', pop);
    else { io.to(receiver).emit('receive_message', pop); io.to(sender).emit('receive_message', pop); }
  });
  socket.on('typing', (d) => {
    if (d.groupId) socket.to(d.groupId).emit('user_typing', d);
    else io.to(d.receiverId).emit('user_typing', d);
  });
  socket.on('react_message', async ({ messageId, userId, emoji }) => {
    const msg = await Message.findById(messageId);
    if (!msg) return;
    msg.reactions = msg.reactions.filter(r => r.userId !== userId);
    msg.reactions.push({ userId, emoji });
    await msg.save();
    if (msg.groupId) io.to(msg.groupId.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
    else { io.to(msg.receiver.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); io.to(msg.sender.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); }
  });
  socket.on('call_user', (d) => io.to(d.userToCall).emit('incoming_call', d));
  socket.on('answer_call', (d) => io.to(d.to).emit('call_accepted', d.signal));
  socket.on('ice_candidate', (d) => io.to(d.to).emit('ice_candidate', d.candidate));
  socket.on('end_call', (d) => io.to(d.to).emit('call_ended'));
  socket.on('disconnect', () => {
    for (let [u, s] of onlineUsers.entries()) if (s === socket.id) { onlineUsers.delete(u); break; }
    io.emit('online_users', Array.from(onlineUsers.keys()));
  });
});

// Support both /admin and /users for Admin Panel
app.get(['/admin', '/users'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
