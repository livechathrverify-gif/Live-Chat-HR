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

const MONGO_URI = process.env.MONGO_URI || "mongodb+srv://livechathrverify_db_user:Hridoy03924859@cluster0.uhxpghg.mongodb.net/livechathr?retryWrites=true&w=majority";
mongoose.connect(MONGO_URI).then(() => console.log('MongoDB Connected!')).catch(err => console.error('DB Error:', err));

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, default: '' },
  phone: { type: String, default: '' },
  contact: { type: String, required: true, unique: true },
  password: { type: String, default: '' },
  language: { type: String, default: 'en' },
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

app.post('/api/auth', async (req, res) => {
  try {
    const { name, contact, password } = req.body;
    if (!name || !contact) return res.status(400).json({ error: 'Name and Email/Phone required!' });
    const clean = contact.trim().toLowerCase();
    let user = await User.findOne({ $or: [{ contact: clean }, { email: clean }, { phone: clean }] });
    if (!user) {
      const isEmail = clean.includes('@');
      user = await User.create({
        name: name.trim(),
        contact: clean,
        email: isEmail ? clean : '',
        phone: !isEmail ? clean : '',
        password: password || ''
      });
    } else {
      if (user.password && password && user.password !== password) {
        return res.status(401).json({ error: 'Wrong password!' });
      }
    }
    user = await User.findById(user._id).populate('friends', 'name contact email phone').populate('friendRequests', 'name contact email phone').populate('sentRequests', 'name contact email phone');
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: 'Auth error' }); }
});

app.put('/api/profile/:id', async (req, res) => {
  try {
    const { name, email, phone, password, language } = req.body;
    const primaryContact = (email || phone || '').trim().toLowerCase();
    const updateData = { name: name.trim(), email: (email || '').trim().toLowerCase(), phone: (phone || '').trim(), language: language || 'en' };
    if (primaryContact) updateData.contact = primaryContact;
    if (password !== undefined) updateData.password = password;
    const user = await User.findByIdAndUpdate(req.params.id, updateData, { new: true })
      .populate('friends', 'name contact email phone').populate('friendRequests', 'name contact email phone').populate('sentRequests', 'name contact email phone');
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: 'Email or Phone already in use!' }); }
});

app.post('/api/forgot-password', async (req, res) => {
  try {
    const { contact, newPassword } = req.body;
    const clean = contact.trim().toLowerCase();
    const user = await User.findOneAndUpdate({ $or: [{ contact: clean }, { email: clean }, { phone: clean }] }, { password: newPassword }, { new: true });
    if (!user) return res.status(404).json({ error: 'Account not found!' });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Reset failed' }); }
});
app.get('/api/user/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id).populate('friends', 'name contact email phone').populate('friendRequests', 'name contact email phone').populate('sentRequests', 'name contact email phone');
    if (!user) return res.status(404).json({ error: 'Not found' });
    const groups = await Group.find({ members: req.params.id }).populate('members', 'name contact');
    res.json({ user, groups });
  } catch (err) { res.status(500).json({ error: 'Error' }); }
});

app.get('/api/search', async (req, res) => {
  try {
    const { q, currentUserId } = req.query;
    if (!q || !q.trim()) return res.json([]);
    const users = await User.find({
      _id: { $ne: currentUserId },
      $or: [{ name: { $regex: q.trim(), $options: 'i' } }, { contact: { $regex: q.trim(), $options: 'i' } }, { email: { $regex: q.trim(), $options: 'i' } }, { phone: { $regex: q.trim(), $options: 'i' } }]
    }).select('name contact email phone');
    res.json(users);
  } catch (err) { res.status(500).json({ error: 'Search error' }); }
});

app.post('/api/friend-request/send', async (req, res) => {
  try {
    const { fromId, toId } = req.body;
    const s = await User.findById(fromId), r = await User.findById(toId);
    if (!r.friendRequests.includes(fromId)) { r.friendRequests.push(fromId); s.sentRequests.push(toId); await r.save(); await s.save(); }
    io.to(toId).emit('request_update'); res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Failed' }); }
});

app.post('/api/friend-request/respond', async (req, res) => {
  try {
    const { userId, requesterId, action } = req.body;
    const u = await User.findById(userId), r = await User.findById(requesterId);
    u.friendRequests = u.friendRequests.filter(id => id.toString() !== requesterId);
    r.sentRequests = r.sentRequests.filter(id => id.toString() !== userId);
    if (action === 'accept') {
      if (!u.friends.includes(requesterId)) u.friends.push(requesterId);
      if (!r.friends.includes(userId)) r.friends.push(userId);
    }
    await u.save(); await r.save();
    io.to(requesterId).emit('request_update'); io.to(userId).emit('request_update');
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Failed' }); }
});

app.post('/api/groups/create', async (req, res) => {
  try {
    const { name, adminId, memberIds } = req.body;
    const all = Array.from(new Set([adminId, ...memberIds]));
    const group = await Group.create({ name, admin: adminId, members: all });
    all.forEach(id => io.to(id.toString()).emit('request_update'));
    res.json({ success: true, group });
  } catch (err) { res.status(500).json({ error: 'Failed' }); }
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  res.json({ success: true, url: `/uploads/${req.file.filename}` });
});

app.get('/api/messages', async (req, res) => {
  try {
    const { userId, peerId, groupId } = req.query;
    const q = (groupId && groupId !== 'null') ? { groupId } : { groupId: null, $or: [{ sender: userId, receiver: peerId }, { sender: peerId, receiver: userId }] };
    res.json(await Message.find(q).populate('sender', 'name').sort({ createdAt: 1 }));
  } catch (err) { res.status(500).json({ error: 'Error' }); }
});

app.post('/api/messages/delete', async (req, res) => {
  try {
    const { messageId, userId } = req.body;
    const msg = await Message.findById(messageId);
    if (!msg || msg.sender.toString() !== userId) return res.status(403).json({ error: 'Denied' });
    if (msg.mediaUrl) { const fp = path.join(__dirname, 'public', msg.mediaUrl); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
    msg.isDeleted = true; msg.text = 'This message was deleted'; msg.mediaUrl = ''; msg.mediaType = 'none';
    await msg.save();
    if (msg.groupId) io.to(msg.groupId.toString()).emit('message_deleted', { messageId });
    else { io.to(msg.receiver.toString()).emit('message_deleted', { messageId }); io.to(msg.sender.toString()).emit('message_deleted', { messageId }); }
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Error' }); }
});

// Direct Admin Control APIs
app.get('/api/admin/dashboard', async (req, res) => {
  const users = await User.find().sort({ createdAt: -1 });
  res.json({ users, stats: { totalUsers: users.length, onlineUsers: onlineUsers.size, totalMessages: await Message.countDocuments(), totalGroups: await Group.countDocuments() } });
});

app.put('/api/admin/user/:id', async (req, res) => {
  try {
    const { name, email, phone, password } = req.body;
    const contact = (email || phone || '').trim().toLowerCase();
    await User.findByIdAndUpdate(req.params.id, { name: name.trim(), email: (email || '').trim().toLowerCase(), phone: (phone || '').trim(), contact, password });
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: 'Update failed' }); }
});

app.delete('/api/admin/user/:id', async (req, res) => {
  const uid = req.params.id;
  await User.findByIdAndDelete(uid);
  await User.updateMany({}, { $pull: { friends: uid, friendRequests: uid, sentRequests: uid } });
  await Message.deleteMany({ $or: [{ sender: uid }, { receiver: uid }] });
  io.to(uid).emit('force_logout');
  res.json({ success: true });
});

const onlineUsers = new Map();
io.on('connection', (socket) => {
  socket.on('join', (uid) => { socket.join(uid); onlineUsers.set(uid, socket.id); io.emit('online_users', Array.from(onlineUsers.keys())); });
  socket.on('join_group', (gid) => socket.join(gid));
  socket.on('send_message', async (d) => {
    const msg = await Message.create({ sender: d.sender, receiver: d.groupId ? null : d.receiver, groupId: d.groupId || null, text: d.text || '', mediaUrl: d.mediaUrl || '', mediaType: d.mediaType || 'none' });
    const pop = await Message.findById(msg._id).populate('sender', 'name');
    if (d.groupId) io.to(d.groupId).emit('receive_message', pop);
    else { io.to(d.receiver).emit('receive_message', pop); io.to(d.sender).emit('receive_message', pop); }
  });
  socket.on('typing', (d) => d.groupId ? socket.to(d.groupId).emit('user_typing', d) : io.to(d.receiverId).emit('user_typing', d));
  socket.on('react_message', async ({ messageId, userId, emoji }) => {
    const msg = await Message.findById(messageId);
    if (!msg) return;
    msg.reactions = msg.reactions.filter(r => r.userId !== userId); msg.reactions.push({ userId, emoji }); await msg.save();
    if (msg.groupId) io.to(msg.groupId.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
    else { io.to(msg.receiver.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); io.to(msg.sender.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); }
  });
  socket.on('call_user', (d) => io.to(d.userToCall).emit('incoming_call', d));
  socket.on('answer_call', (d) => io.to(d.to).emit('call_accepted', d.signal));
  socket.on('ice_candidate', (d) => io.to(d.to).emit('ice_candidate', d.candidate));
  socket.on('end_call', (d) => io.to(d.to).emit('call_ended'));
  socket.on('disconnect', () => { for (let [u, s] of onlineUsers.entries()) if (s === socket.id) { onlineUsers.delete(u); break; } io.emit('online_users', Array.from(onlineUsers.keys())); });
});

app.post('/api/admin/login',(req,res)=>{if(req.body.username==='Hridoy'&&req.body.password==='Hridoy 03924859')res.json({success:true});else res.status(401).json({error:'Invalid Admin Username or Password'})});
app.get(['/admin', '/users'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
server.listen(process.env.PORT || 10000, () => console.log('Live Chat HR v3.0 Ready'));
