require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mongoose = require('mongoose');
const multer = require('multer');
const nodemailer = require('nodemailer');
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

const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: { user: 'hridoy83300@gmail.com', pass: 'vcvkpudxgrwueubd' }
});
const otpStore = new Map();
const userSchema = new mongoose.Schema({
  name: { type: String, required: true }, email: { type: String, default: '' }, phone: { type: String, default: '' },
  contact: { type: String, required: true, unique: true }, password: { type: String, default: '' },
  avatar: { type: String, default: '' }, theme: { type: String, default: 'wa-dark' }, language: { type: String, default: 'en' },
  isBanned: { type: Boolean, default: false },
  friends: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  friendRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  sentRequests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  createdAt: { type: Date, default: Date.now }
});
const User = mongoose.model('User', userSchema);

const groupSchema = new mongoose.Schema({
  name: { type: String, required: true }, admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], createdAt: { type: Date, default: Date.now }
});
const Group = mongoose.model('Group', groupSchema);

const messageSchema = new mongoose.Schema({
  sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receiver: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  groupId: { type: mongoose.Schema.Types.ObjectId, ref: 'Group', default: null },
  text: { type: String, default: '' }, mediaUrl: { type: String, default: '' }, fileName: { type: String, default: '' },
  mediaType: { type: String, default: 'none' }, extraData: { type: mongoose.Schema.Types.Mixed, default: null },
  reactions: [{ userId: String, emoji: String }], isDeleted: { type: Boolean, default: false }, createdAt: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

const settingSchema = new mongoose.Schema({
  key: { type: String, default: 'global' }, adminUser: { type: String, default: 'Hridoy' }, adminPass: { type: String, default: 'Hridoy 03924859' },
  announcement: { type: String, default: '' }, bannedWords: { type: String, default: '' }, maintenance: { type: Boolean, default: false }
});
const Setting = mongoose.model('Setting', settingSchema);
async function getSettings() { let s = await Setting.findOne({ key: 'global' }); if (!s) s = await Setting.create({ key: 'global' }); return s; }


app.post("/api/auth", async (req, res) => {
  try {
    const sys = await getSettings();
    if (sys.maintenance) return res.status(503).json({ error: "App is currently under maintenance." });
    const { name, contact, password } = req.body;
    if (!contact || !password) return res.status(400).json({ error: "Email/Phone and Password required!" });
    if (password.length < 8) return res.status(400).json({ error: "Password must be at least 8 characters!" });
    const clean = contact.trim().toLowerCase();
    let user = await User.findOne({ $or: [{ contact: clean }, { email: clean }, { phone: clean }] });
    if (!user) {
      if (!name || !name.trim()) return res.status(400).json({ error: "Full Name is required to create account!" });
      const isEmail = clean.includes("@");
      user = await User.create({ name: name.trim(), contact: clean, email: isEmail ? clean : "", phone: !isEmail ? clean : "", password });
    } else {
      if (user.isBanned) return res.status(403).json({ error: "Account suspended by Admin!" });
      if (user.password && user.password !== password) return res.status(401).json({ error: "Wrong password!" });
      if (!user.password) { user.password = password; await user.save(); }
    }
    user = await User.findById(user._id).populate("friends", "name contact email phone avatar").populate("friendRequests", "name contact email phone avatar").populate("sentRequests", "name contact email phone avatar");
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: "Authentication failed!" }); }
});

app.post('/api/send-otp', async (req, res) => {
  try {
    const sys = await getSettings();
    if (sys.maintenance) return res.status(503).json({ error: 'App is under maintenance.' });
    const email = (req.body.email || '').trim().toLowerCase();
    if (!email || !email.includes('@')) return res.status(400).json({ error: 'Enter a valid Email!' });
    const existing = await User.findOne({ $or: [{ email }, { contact: email }] });
    if (existing && existing.isBanned) return res.status(403).json({ error: 'Account suspended!' });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    otpStore.set(email, { code, expires: Date.now() + 5 * 60 * 1000 });
    await transporter.sendMail({
      from: '"Live Chat HR" <hridoy83300@gmail.com>', to: email, subject: 'Live Chat HR Verification Code',
      html: `<div style="font-family:sans-serif;padding:20px;background:#0b141a;color:#fff;border-radius:12px;"><h2 style="color:#00a884;">Live Chat HR</h2><p>Verification Code:</p><h1 style="letter-spacing:6px;color:#22c55e;">${code}</h1></div>`
    });
    res.json({ success: true, isNewUser: !existing });
  } catch (err) { res.status(500).json({ error: 'Failed to send code!' }); }
});

app.post('/api/verify-otp', async (req, res) => {
  try {
    const { name, email, code, password } = req.body;
    const clean = (email || '').trim().toLowerCase();
    const record = otpStore.get(clean);
    if (!record || record.code !== (code || '').trim() || Date.now() > record.expires) return res.status(400).json({ error: 'Invalid or expired code!' });
    let user = await User.findOne({ $or: [{ email: clean }, { contact: clean }] });
    if (!user) {
      if (!name || !name.trim()) return res.status(400).json({ error: 'Full Name required!' });
      if (password && password.length < 8) return res.status(400).json({ error: 'Password must be 8+ chars!' });
      user = await User.create({ name: name.trim(), email: clean, contact: clean, password: password || '' });
    }
    otpStore.delete(clean);
    user = await User.findById(user._id).populate('friends', 'name contact email phone avatar').populate('friendRequests', 'name contact email phone avatar').populate('sentRequests', 'name contact email phone avatar');
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: 'Verification error' }); }
});

app.post('/api/login-pass', async (req, res) => {
  try {
    const { contact, password } = req.body;
    const clean = (contact || '').trim().toLowerCase();
    const user = await User.findOne({ $or: [{ email: clean }, { phone: clean }, { contact: clean }], password });
    if (!user) return res.status(401).json({ error: 'Invalid credentials!' });
    if (user.isBanned) return res.status(403).json({ error: 'Account suspended!' });
    const pop = await User.findById(user._id).populate('friends', 'name contact email phone avatar').populate('friendRequests', 'name contact email phone avatar').populate('sentRequests', 'name contact email phone avatar');
    res.json({ success: true, user: pop });
  } catch (err) { res.status(500).json({ error: 'Login error' }); }
});
app.put('/api/profile/:id', async (req, res) => {
  try {
    const { name, email, phone, password, avatar, theme, language } = req.body;
    if (password && password.length > 0 && password.length < 8) return res.status(400).json({ error: 'Password must be 8+ chars!' });
    const primaryContact = (email || phone || '').trim().toLowerCase();
    const upd = { name: name.trim(), email: (email || '').trim().toLowerCase(), phone: (phone || '').trim(), theme: theme || 'wa-dark', language: language || 'en' };
    if (avatar !== undefined) upd.avatar = avatar;
    if (primaryContact) upd.contact = primaryContact;
    if (password !== undefined) upd.password = password;
    const user = await User.findByIdAndUpdate(req.params.id, upd, { new: true }).populate('friends', 'name contact email phone avatar').populate('friendRequests', 'name contact email phone avatar').populate('sentRequests', 'name contact email phone avatar');
    res.json({ success: true, user });
  } catch (err) { res.status(500).json({ error: 'Email or Phone in use!' }); }
});

app.get('/api/user/:id', async (req, res) => {
  const sys = await getSettings();
  const user = await User.findById(req.params.id).populate('friends', 'name contact email phone avatar').populate('friendRequests', 'name contact email phone avatar').populate('sentRequests', 'name contact email phone avatar');
  if (!user || user.isBanned || sys.maintenance) return res.status(403).json({ error: 'Denied' });
  const groups = await Group.find({ members: req.params.id }).populate('members', 'name contact avatar');
  res.json({ user, groups, announcement: sys.announcement });
});

app.get('/api/search', async (req, res) => {
  const { q, currentUserId } = req.query;
  if (!q || !q.trim()) return res.json([]);
  res.json(await User.find({ _id: { $ne: currentUserId }, isBanned: false, $or: [{ name: { $regex: q.trim(), $options: 'i' } }, { contact: { $regex: q.trim(), $options: 'i' } }, { email: { $regex: q.trim(), $options: 'i' } }, { phone: { $regex: q.trim(), $options: 'i' } }] }).select('name contact email phone avatar'));
});

app.post('/api/friend-request/send', async (req, res) => {
  const { fromId, toId } = req.body;
  const s = await User.findById(fromId), r = await User.findById(toId);
  if (!r.friendRequests.includes(fromId)) { r.friendRequests.push(fromId); s.sentRequests.push(toId); await r.save(); await s.save(); }
  io.to(toId).emit('request_update'); res.json({ success: true });
});

app.post('/api/friend-request/respond', async (req, res) => {
  const { userId, requesterId, action } = req.body;
  const u = await User.findById(userId), r = await User.findById(requesterId);
  u.friendRequests = u.friendRequests.filter(id => id.toString() !== requesterId);
  r.sentRequests = r.sentRequests.filter(id => id.toString() !== userId);
  if (action === 'accept') { if (!u.friends.includes(requesterId)) u.friends.push(requesterId); if (!r.friends.includes(userId)) r.friends.push(userId); }
  await u.save(); await r.save();
  io.to(requesterId).emit('request_update'); io.to(userId).emit('request_update');
  res.json({ success: true });
});

app.post('/api/groups/create', async (req, res) => {
  const { name, adminId, memberIds } = req.body;
  const all = Array.from(new Set([adminId, ...memberIds]));
  const group = await Group.create({ name, admin: adminId, members: all });
  all.forEach(id => io.to(id.toString()).emit('request_update'));
  res.json({ success: true, group });
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  res.json({ success: true, url: `/uploads/${req.file.filename}`, name: req.file.originalname });
});

app.get('/api/messages', async (req, res) => {
  const { userId, peerId, groupId } = req.query;
  const q = (groupId && groupId !== 'null') ? { groupId } : { groupId: null, $or: [{ sender: userId, receiver: peerId }, { sender: peerId, receiver: userId }] };
  res.json(await Message.find(q).populate('sender', 'name avatar').sort({ createdAt: 1 }));
});

app.post('/api/messages/delete', async (req, res) => {
  try {
    const { messageId, userId } = req.body;
    const msg = await Message.findById(messageId);
    if (!msg || String(msg.sender) !== String(userId)) return res.status(403).json({ error: "Denied" });
    if (msg.mediaUrl) { try { const fp = path.join(__dirname, "public", msg.mediaUrl); if (fs.existsSync(fp)) fs.unlinkSync(fp); } catch(e){} }
    msg.isDeleted = true; msg.text = "This message was deleted"; msg.mediaUrl = ""; msg.mediaType = "none"; msg.extraData = null;
    await msg.save();
    if (msg.groupId) io.to(String(msg.groupId)).emit("message_deleted", { messageId: String(messageId) });
    else {
      if (msg.receiver) io.to(String(msg.receiver)).emit("message_deleted", { messageId: String(messageId) });
      io.to(String(msg.sender)).emit("message_deleted", { messageId: String(messageId) });
    }
    res.json({ success: true });
  } catch (err) { res.status(500).json({ error: "Delete error" }); }
});
  if (msg.mediaUrl) { const fp = path.join(__dirname, 'public', msg.mediaUrl); if (fs.existsSync(fp)) fs.unlinkSync(fp); }
  msg.isDeleted = true; msg.text = 'This message was deleted'; msg.mediaUrl = ''; msg.mediaType = 'none';
  await msg.save();
  if (msg.groupId) io.to(msg.groupId.toString()).emit('message_deleted', { messageId });
  else { io.to(msg.receiver.toString()).emit('message_deleted', { messageId }); io.to(msg.sender.toString()).emit('message_deleted', { messageId }); }
  res.json({ success: true });
});

app.post('/api/admin/login', async (req, res) => {
  const s = await getSettings();
  if (req.body.username === s.adminUser && req.body.password === s.adminPass) res.json({ success: true });
  else res.status(401).json({ error: 'Invalid Admin Login' });
});
app.post('/api/admin/credentials', async (req, res) => {
  const { newUsername, newPassword } = req.body;
  if (!newUsername || !newPassword || newPassword.length < 8) return res.status(400).json({ error: 'Password must be 8+ chars!' });
  await Setting.findOneAndUpdate({ key: 'global' }, { adminUser: newUsername.trim(), adminPass: newPassword }, { upsert: true });
  res.json({ success: true });
});
app.get('/api/admin/dashboard', async (req, res) => {
  const users = await User.find().sort({ createdAt: -1 }), groups = await Group.find().populate('admin', 'name').sort({ createdAt: -1 }), settings = await getSettings();
  res.json({ users, groups, settings, stats: { totalUsers: users.length, onlineUsers: onlineUsers.size, totalMessages: await Message.countDocuments(), totalGroups: groups.length } });
});
app.put('/api/admin/user/:id', async (req, res) => {
  const { name, email, phone, password, theme, language, avatar } = req.body;
  const contact = (email || phone || '').trim().toLowerCase();
  const upd = { name: name.trim(), email: (email || '').trim().toLowerCase(), phone: (phone || '').trim(), contact, password, theme, language };
  if (avatar !== undefined) upd.avatar = avatar;
  await User.findByIdAndUpdate(req.params.id, upd); io.to(req.params.id).emit('request_update'); res.json({ success: true });
});
app.post('/api/admin/user/:id/ban', async (req, res) => { const u = await User.findById(req.params.id); u.isBanned = !u.isBanned; await u.save(); if (u.isBanned) io.to(req.params.id).emit('force_logout'); res.json({ success: true }); });
app.delete('/api/admin/user/:id', async (req, res) => { const uid = req.params.id; await User.findByIdAndDelete(uid); await User.updateMany({}, { $pull: { friends: uid, friendRequests: uid, sentRequests: uid } }); await Message.deleteMany({ $or: [{ sender: uid }, { receiver: uid }] }); io.to(uid).emit('force_logout'); res.json({ success: true }); });
app.delete('/api/admin/group/:id', async (req, res) => { await Group.findByIdAndDelete(req.params.id); await Message.deleteMany({ groupId: req.params.id }); io.emit('request_update'); res.json({ success: true }); });
app.post('/api/admin/settings', async (req, res) => { const { announcement, bannedWords, maintenance } = req.body; await Setting.findOneAndUpdate({ key: 'global' }, { announcement, bannedWords, maintenance }, { upsert: true }); if (maintenance) io.emit('force_logout'); else io.emit('request_update'); res.json({ success: true }); });

const onlineUsers = new Map();
io.on('connection', (socket) => {
  socket.on('join', (uid) => { socket.join(uid); onlineUsers.set(uid, socket.id); io.emit('online_users', Array.from(onlineUsers.keys())); });
  socket.on('join_group', (gid) => socket.join(gid));
  socket.on('send_message', async (d) => {
    const sys = await getSettings(); let cleanText = d.text || '';
    if (sys.bannedWords && cleanText && sys.bannedWords.split(',').map(w => w.trim().toLowerCase()).filter(Boolean).some(w => cleanText.toLowerCase().includes(w))) return;
    const msg = await Message.create({ sender: d.sender, receiver: d.groupId ? null : d.receiver, groupId: d.groupId || null, text: cleanText, mediaUrl: d.mediaUrl || '', fileName: d.fileName || '', mediaType: d.mediaType || 'none', extraData: d.extraData || null });
    const pop = await Message.findById(msg._id).populate('sender', 'name avatar');
    if (d.groupId) io.to(d.groupId).emit('receive_message', pop); else { io.to(d.receiver).emit('receive_message', pop); io.to(d.sender).emit('receive_message', pop); }
  });
  socket.on('vote_poll', async ({ messageId, optionIdx, userId }) => {
    const msg = await Message.findById(messageId); if (!msg || !msg.extraData) return;
    msg.extraData.options.forEach(opt => { opt.votes = (opt.votes || []).filter(id => id !== userId); });
    msg.extraData.options[optionIdx].votes.push(userId); msg.markModified('extraData'); await msg.save();
    if (msg.groupId) io.to(msg.groupId.toString()).emit('poll_updated', { messageId, extraData: msg.extraData }); else { io.to(msg.receiver.toString()).emit('poll_updated', { messageId, extraData: msg.extraData }); io.to(msg.sender.toString()).emit('poll_updated', { messageId, extraData: msg.extraData }); }
  });
  socket.on('typing', (d) => d.groupId ? socket.to(d.groupId).emit('user_typing', d) : io.to(d.receiverId).emit('user_typing', d));
  socket.on('react_message', async ({ messageId, userId, emoji }) => {
    const msg = await Message.findById(messageId); if (!msg) return;
    msg.reactions = msg.reactions.filter(r => r.userId !== userId); msg.reactions.push({ userId, emoji }); await msg.save();

    if (msg.groupId) io.to(msg.groupId.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
    else { io.to(msg.receiver.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); io.to(msg.sender.toString()).emit('message_reacted', { messageId, reactions: msg.reactions }); }
  });
  socket.on('disconnect', () => { for (let [u, s] of onlineUsers.entries()) if (s === socket.id) { onlineUsers.delete(u); break; } io.emit('online_users', Array.from(onlineUsers.keys())); });
});
app.get(['/admin', '/users'], (req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
server.listen(process.env.PORT || 10000, () => console.log('Live Chat HR v7.0 Ready'));
