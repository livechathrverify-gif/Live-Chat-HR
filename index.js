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
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use(express.static(path.join(__dirname, 'public')));

const uploadDir = path.join(__dirname, 'public/uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

const MONGO_URI = process.env.MONGO_URI || "আপনার_MONGODB_CONNECTION_STRING_এখানে_দিন";
mongoose.connect(MONGO_URI)
  .then(() => console.log('MongoDB Connected!'))
  .catch(err => console.error('DB Error:', err));

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  phone: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  avatar: { type: String, default: '' },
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
  seen: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

const ADMIN_USER = process.env.ADMIN_USER || "admin";
const ADMIN_PASS = process.env.ADMIN_PASS || "hr123456";

app.post('/api/register', async (req, res) => {
  try {
    const { name, phone, password } = req.body;
    const exists = await User.findOne({ phone });
    if (exists) return res.status(400).json({ error: 'এই নাম্বার দিয়ে ইতিমধ্যে অ্যাকাউন্ট খোলা আছে!' });
    const user = await User.create({ name, phone, password });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: 'রেজিস্ট্রেশন ব্যর্থ হয়েছে' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { phone, password } = req.body;
    const user = await User.findOne({ phone, password })
      .populate('friends', 'name phone avatar')
      .populate('friendRequests', 'name phone avatar')
      .populate('sentRequests', 'name phone avatar');
    if (!user) return res.status(401).json({ error: 'ভুল নাম্বার অথবা পাসওয়ার্ড!' });
    res.json({ success: true, user });
  } catch (err) {
    res.status(500).json({ error: 'লগইন সমস্যা হয়েছে' });
  }
});

app.get('/api/user/:id', async (req, res) => {
  try {
    const user = await User.findById(req.params.id)
      .populate('friends', 'name phone avatar')
      .populate('friendRequests', 'name phone avatar')
      .populate('sentRequests', 'name phone avatar');
    if (!user) return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি' });
    const groups = await Group.find({ members: req.params.id }).populate('members', 'name phone');
    res.json({ user, groups });
  } catch (err) {
    res.status(500).json({ error: 'ডাটা লোড হয়নি' });
  }
});

app.get('/api/search', async (req, res) => {
  try {
    const { q, currentUserId } = req.query;
    if (!q || q.trim().length < 1) return res.json([]);
    const users = await User.find({
      _id: { $ne: currentUserId },
      $or: [
        { name: { $regex: q, $options: 'i' } },
        { phone: { $regex: q, $options: 'i' } }
      ]
    }).select('name phone avatar');
    res.json(users);
  } catch (err) {
    res.status(500).json({ error: 'সার্চ করা যায়নি' });
  }
});

app.post('/api/friend-request/send', async (req, res) => {
  try {
    const { fromId, toId } = req.body;
    const sender = await User.findById(fromId);
    const receiver = await User.findById(toId);
    if (!sender || !receiver) return res.status(404).json({ error: 'ইউজার পাওয়া যায়নি' });

    if (sender.friends.includes(toId)) return res.status(400).json({ error: 'ইতিমধ্যে বন্ধু তালিকায় আছেন' });
    if (!receiver.friendRequests.includes(fromId)) {
      receiver.friendRequests.push(fromId);
      sender.sentRequests.push(toId);
      await receiver.save();
      await sender.save();
    }
    io.to(toId).emit('request_update');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'রিকোয়েস্ট পাঠানো যায়নি' });
  }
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
    await user.save();
    await requester.save();

    io.to(requesterId).emit('request_update');
    io.to(userId).emit('request_update');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'অ্যাকশন সফল হয়নি' });
  }
});
app.post('/api/groups/create', async (req, res) => {
  try {
    const { name, adminId, memberIds } = req.body;
    const allMembers = Array.from(new Set([adminId, ...memberIds]));
    const group = await Group.create({ name, admin: adminId, members: allMembers });
    allMembers.forEach(mId => io.to(mId.toString()).emit('request_update'));
    res.json({ success: true, group });
  } catch (err) {
    res.status(500).json({ error: 'গ্রুপ তৈরি করা যায়নি' });
  }
});

app.post('/api/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'ফাইল পাওয়া যায়নি' });
  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({ success: true, url: fileUrl });
});

app.get('/api/messages', async (req, res) => {
  try {
    const { userId, peerId, groupId } = req.query;
    let query = {};
    if (groupId && groupId !== 'null') {
      query = { groupId };
    } else {
      query = {
        groupId: null,
        $or: [
          { sender: userId, receiver: peerId },
          { sender: peerId, receiver: userId }
        ]
      };
    }
    const messages = await Message.find(query).populate('sender', 'name').sort({ createdAt: 1 });
    res.json(messages);
  } catch (err) {
    res.status(500).json({ error: 'মেসেজ লোড হয়নি' });
  }
});

app.post('/api/messages/delete', async (req, res) => {
  try {
    const { messageId, userId } = req.body;
    const msg = await Message.findById(messageId);
    if (!msg) return res.status(404).json({ error: 'মেসেজ পাওয়া যায়নি' });
    if (msg.sender.toString() !== userId) return res.status(403).json({ error: 'অনুমতি নেই' });

    if (msg.mediaUrl) {
      const filePath = path.join(__dirname, 'public', msg.mediaUrl);
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    }

    msg.isDeleted = true;
    msg.text = 'এই মেসেজটি ডিলিট করা হয়েছে';
    msg.mediaUrl = '';
    msg.mediaType = 'none';
    await msg.save();

    if (msg.groupId) {
      io.to(msg.groupId.toString()).emit('message_deleted', { messageId });
    } else {
      io.to(msg.receiver.toString()).emit('message_deleted', { messageId });
      io.to(msg.sender.toString()).emit('message_deleted', { messageId });
    }
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'ডিলিট করা যায়নি' });
  }
});

app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body;
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    res.json({ success: true, token: "HR_SUPER_ADMIN_TOKEN_2026" });
  } else {
    res.status(401).json({ error: 'ভুল অ্যাডমিন আইডি বা পাসওয়ার্ড!' });
  }
});

app.get('/api/admin/dashboard', async (req, res) => {
  try {
    const users = await User.find().sort({ createdAt: -1 });
    const totalMessages = await Message.countDocuments();
    const totalGroups = await Group.countDocuments();
    res.json({
      users,
      stats: {
        totalUsers: users.length,
        onlineUsers: onlineUsers.size,
        totalMessages,
        totalGroups
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'ড্যাশবোর্ড লোড হয়নি' });
  }
});

app.put('/api/admin/user/:id', async (req, res) => {
  try {
    const { name, phone, password } = req.body;
    const updatedUser = await User.findByIdAndUpdate(
      req.params.id,
      { name, phone, password },
      { new: true }
    );
    res.json({ success: true, user: updatedUser });
  } catch (err) {
    res.status(500).json({ error: 'আপডেট ব্যর্থ হয়েছে' });
  }
});

app.delete('/api/admin/user/:id', async (req, res) => {
  try {
    const uid = req.params.id;
    await User.findByIdAndDelete(uid);
    await User.updateMany({}, { $pull: { friends: uid, friendRequests: uid, sentRequests: uid } });
    await Message.deleteMany({ $or: [{ sender: uid }, { receiver: uid }] });
    io.to(uid).emit('force_logout');
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ error: 'অ্যাকাউন্ট ডিলিট করা যায়নি' });
  }
});

const onlineUsers = new Map();

io.on('connection', (socket) => {
  socket.on('join', (userId) => {
    socket.join(userId);
    onlineUsers.set(userId, socket.id);
    io.emit('online_users', Array.from(onlineUsers.keys()));
  });

  socket.on('join_group', (groupId) => {
    socket.join(groupId);
  });

  socket.on('send_message', async (data) => {
    try {
      const { sender, receiver, groupId, text, mediaUrl, mediaType } = data;
      const newMsg = await Message.create({
        sender,
        receiver: groupId ? null : receiver,
        groupId: groupId || null,
        text: text || '',
        mediaUrl: mediaUrl || '',
        mediaType: mediaType || 'none'
      });
      const populatedMsg = await Message.findById(newMsg._id).populate('sender', 'name');

      if (groupId) {
        io.to(groupId).emit('receive_message', populatedMsg);
      } else {
        io.to(receiver).emit('receive_message', populatedMsg);
        io.to(sender).emit('receive_message', populatedMsg);
      }
    } catch (err) {
      console.error(err);
    }
  });

  socket.on('typing', ({ senderId, senderName, receiverId, groupId, isTyping }) => {
    if (groupId) {
      socket.to(groupId).emit('user_typing', { senderId, senderName, groupId, isTyping });
    } else {
      io.to(receiverId).emit('user_typing', { senderId, senderName, isTyping });
    }
  });

  socket.on('react_message', async ({ messageId, userId, emoji }) => {
    try {
      const msg = await Message.findById(messageId);
      if (!msg) return;
      msg.reactions = msg.reactions.filter(r => r.userId !== userId);
      msg.reactions.push({ userId, emoji });
      await msg.save();

      if (msg.groupId) {
        io.to(msg.groupId.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
      } else {
        io.to(msg.receiver.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
        io.to(msg.sender.toString()).emit('message_reacted', { messageId, reactions: msg.reactions });
      }
    } catch (err) {}
  });

  socket.on('call_user', ({ userToCall, signalData, from, name, callType }) => {
    io.to(userToCall).emit('incoming_call', { signal: signalData, from, name, callType });
  });

  socket.on('answer_call', ({ to, signal }) => {
    io.to(to).emit('call_accepted', signal);
  });

  socket.on('ice_candidate', ({ to, candidate }) => {
    io.to(to).emit('ice_candidate', candidate);
  });

  socket.on('end_call', ({ to }) => {
    io.to(to).emit('call_ended');
  });

  socket.on('disconnect', () => {
    for (let [uid, sid] of onlineUsers.entries()) {
      if (sid === socket.id) {
        onlineUsers.delete(uid);
        break;
      }
    }
    io.emit('online_users', Array.from(onlineUsers.keys()));
  });
});

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

const PORT = process.env.PORT || 10000;
server.listen(PORT, () => console.log(`Server running on port ${PORT}`));
