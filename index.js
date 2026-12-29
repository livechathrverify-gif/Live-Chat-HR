const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const fs = require("fs");
const mongoose = require("mongoose");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 15e6 });

app.use(express.urlencoded({ extended: true, limit: "15mb" }));
app.use(express.json({ limit: "15mb" }));

const MONGO_URI = "mongodb+srv://livechathrverify_db_user:Hridoy03924859@cluster0.uhxpghg.mongodb.net/livechat?retryWrites=true&w=majority";

let useDb = false;
let UserModel, MsgModel;

mongoose.connect(MONGO_URI).then(() => {
  console.log("MongoDB Connected!");
  useDb = true;
}).catch(err => console.log("DB Error:", err));

UserModel = mongoose.model("User", new mongoose.Schema({
  id: String, name: String, phone: String, pass: String, bio: String, dp: String
}));
MsgModel = mongoose.model("Message", new mongoose.Schema({
  msgId: String, room: String, userId: String, user: String, dp: String,
  text: String, image: String, audio: String, time: String, seen: Boolean, reaction: String
}));

let history = fs.existsSync("messages.json") ? JSON.parse(fs.readFileSync("messages.json")) : [];
let users = fs.existsSync("users.json") ? JSON.parse(fs.readFileSync("users.json")) : {};

function saveLocal() {
  fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
  fs.writeFileSync("messages.json", JSON.stringify(history));
}

app.get("/", (req, res) => res.sendFile(__dirname + "/index.html"));

app.get("/users", async (req, res) => {
  const list = useDb ? await UserModel.find({}) : Object.values(users);
  let cards = list.map(u => `
    <div style="border:1px solid #ccc;padding:10px;margin:10px;border-radius:8px;font-family:sans-serif;display:flex;align-items:center;gap:12px;">
      ${u.dp ? `<img src="${u.dp}" style="width:50px;height:50px;border-radius:50%;object-fit:cover;">` : `<div style="width:50px;height:50px;border-radius:50%;background:#0084ff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:bold;">${u.name.charAt(0)}</div>`}
      <div>
        <b>Name:</b> ${u.name} <br>
        <b>Email:</b> ${u.id} <br>
        <b>Mobile:</b> ${u.phone || "N/A"} <br>
        <a href="/del?id=${encodeURIComponent(u.id)}" style="color:red;">Delete User</a>
      </div>
    </div>
  `).join("");
  res.send(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><h2>All Users (${list.length})</h2><a href="/clear" style="background:red;color:white;padding:5px 10px;text-decoration:none;border-radius:4px;">Clear All Chat</a><hr>${cards}</body></html>`);
});

app.get("/del", async (req, res) => {
  if (useDb) await UserModel.deleteOne({ id: req.query.id });
  else { delete users[req.query.id]; saveLocal(); }
  res.redirect("/users");
});

app.get("/clear", async (req, res) => {
  if (useDb) await MsgModel.deleteMany({});
  else { history = []; saveLocal(); }
  res.redirect("/users");
});

io.on("connection", (socket) => {
  socket.on("signup", async (d, cb) => {
    if (useDb) {
      const exists = await UserModel.findOne({ $or: [{ id: d.id }, { phone: d.phone }] });
      if (exists) return cb({ ok: false, msg: "ইমেইল বা মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে!" });
      const newUser = await UserModel.create({ id: d.id, name: d.name, phone: d.phone, pass: d.pass, bio: "Hey there! I am using Live Chat HR.", dp: "" });
      io.emit("users updated");
      return cb({ ok: true, user: newUser });
    }
    if (users[d.id] || Object.values(users).some(u => u.phone === d.phone)) {
      return cb({ ok: false, msg: "ইমেইল বা মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে!" });
    }
    users[d.id] = { id: d.id, name: d.name, phone: d.phone, pass: d.pass, bio: "Hey there! I am using Live Chat HR.", dp: "" };
    saveLocal();
    io.emit("users updated");
    cb({ ok: true, user: users[d.id] });
  });

  socket.on("login", async (d, cb) => {
    let u = useDb ? await UserModel.findOne({ $or: [{ id: d.loginId }, { phone: d.loginId }] }) : (users[d.loginId] || Object.values(users).find(x => x.phone === d.loginId));
    if (!u || u.pass !== d.pass) return cb({ ok: false, msg: "ইমেইল/নম্বর বা পাসওয়ার্ড ভুল হয়েছে!" });
    cb({ ok: true, user: u });
  });

  socket.on("get users", async (cb) => {
    const list = useDb ? await UserModel.find({}, "id name bio dp") : Object.values(users);
    cb(list.map(u => ({ id: u.id, name: u.name, bio: u.bio, dp: u.dp || "" })));
  });

  socket.on("save profile", async (d, cb) => {
    if (useDb) {
      const update = { name: d.name, bio: d.bio };
      if (d.dp !== undefined) update.dp = d.dp;
      const u = await UserModel.findOneAndUpdate({ id: d.id }, update, { new: true });
      io.emit("users updated");
      return cb({ ok: true, user: u });
    }
    if (users[d.id]) {
      users[d.id].name = d.name;
      users[d.id].bio = d.bio;
      if (d.dp !== undefined) users[d.id].dp = d.dp;
      saveLocal();
      io.emit("users updated");
      cb({ ok: true, user: users[d.id] });
    }
  });

  socket.on("get room history", async (room) => {
    const roomMsgs = useDb ? await MsgModel.find({ room }) : history.filter(m => (m.room || "public") === room);
    socket.emit("load history", roomMsgs);
  });

  socket.on("typing", ({ room, name }) => {
    socket.broadcast.emit("user typing", { room, name });
  });

  socket.on("mark seen", async ({ room, viewerId }) => {
    if (useDb) {
      await MsgModel.updateMany({ room, userId: { $ne: viewerId }, seen: false }, { seen: true });
      io.emit("messages seen", { room });
    } else {
      let changed = false;
      history.forEach(m => { if ((m.room || "public") === room && m.userId !== viewerId && !m.seen) { m.seen = true; changed = true; } });
      if (changed) { saveLocal(); io.emit("messages seen", { room }); }
    }
  });

  socket.on("react message", async ({ msgId, reaction, room }) => {
    if (useDb) await MsgModel.updateOne({ msgId }, { reaction });
    else { const m = history.find(x => x.msgId === msgId); if (m) { m.reaction = reaction; saveLocal(); } }
    io.emit("message reacted", { msgId, reaction, room });
  });

  socket.on("delete message", async ({ msgId, room }) => {
    if (useDb) await MsgModel.deleteOne({ msgId });
    else { history = history.filter(x => x.msgId !== msgId); saveLocal(); }
    io.emit("message deleted", { msgId, room });
  });

  socket.on("chat message", async (data) => {
    data.msgId = Date.now().toString() + Math.random().toString(36).substr(2, 4);
    data.room = data.room || "public";
    data.seen = false;
    data.reaction = "";
    if (useDb) {
      const u = await UserModel.findOne({ id: data.userId });
      if (u && u.dp) data.dp = u.dp;
      await MsgModel.create(data);
    } else {
      if (users[data.userId] && users[data.userId].dp) data.dp = users[data.userId].dp;
      history.push(data);
      if (history.length > 500) history.shift();
      saveLocal();
    }
    io.emit("chat message", data);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Server running on port " + PORT));
