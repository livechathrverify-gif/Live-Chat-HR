const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const fs = require("fs");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 10e6 });

app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(express.json({ limit: "10mb" }));

let history = fs.existsSync("messages.json") ? JSON.parse(fs.readFileSync("messages.json")) : [];
let users = fs.existsSync("users.json") ? JSON.parse(fs.readFileSync("users.json")) : {};

app.get("/", (req, res) => res.sendFile(__dirname + "/index.html"));

app.get("/users", (req, res) => {
  let cards = Object.entries(users).map(([id, u]) => `
    <div style="border:1px solid #ccc;padding:10px;margin:10px;border-radius:8px;font-family:sans-serif;display:flex;align-items:center;gap:12px;">
      ${u.dp ? `<img src="${u.dp}" style="width:50px;height:50px;border-radius:50%;object-fit:cover;">` : `<div style="width:50px;height:50px;border-radius:50%;background:#0084ff;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:bold;">${u.name.charAt(0)}</div>`}
      <div>
        <b>Name:</b> ${u.name} <br>
        <b>Email:</b> ${id} <br>
        <b>Mobile:</b> ${u.phone || "N/A"} <br>
        <b>Bio:</b> ${u.bio || "N/A"} <br>
        <a href="/del?id=${encodeURIComponent(id)}" style="color:red;">Delete User</a>
      </div>
    </div>
  `).join("");
  res.send(`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><h2>All Users (${Object.keys(users).length})</h2><a href="/clear" style="background:red;color:white;padding:5px 10px;text-decoration:none;border-radius:4px;">Clear All Chat</a><hr>${cards}</body></html>`);
});

app.get("/del", (req, res) => {
  delete users[req.query.id];
  fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
  res.redirect("/users");
});

app.get("/clear", (req, res) => {
  history = [];
  fs.writeFileSync("messages.json", JSON.stringify(history));
  res.redirect("/users");
});

io.on("connection", (socket) => {
  socket.on("signup", (d, cb) => {
    if (users[d.id]) return cb({ ok: false, msg: "এই ইমেইল দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে!" });
    const phoneExists = Object.values(users).some(u => u.phone === d.phone);
    if (phoneExists) return cb({ ok: false, msg: "এই মোবাইল নম্বর দিয়ে আগেই অ্যাকাউন্ট খোলা হয়েছে!" });

    users[d.id] = { id: d.id, name: d.name, phone: d.phone, pass: d.pass, bio: "Hey there! I am using Live Chat HR.", dp: "" };
    fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
    io.emit("users updated");
    cb({ ok: true, user: users[d.id] });
  });

  socket.on("login", (d, cb) => {
    let u = users[d.loginId];
    if (!u) u = Object.values(users).find(user => user.phone === d.loginId);
    if (!u || u.pass !== d.pass) return cb({ ok: false, msg: "ইমেইল/নম্বর বা পাসওয়ার্ড ভুল হয়েছে!" });
    cb({ ok: true, user: u });
  });

  socket.on("get users", (cb) => {
    const list = Object.values(users).map(u => ({ id: u.id, name: u.name, bio: u.bio, dp: u.dp || "" }));
    cb(list);
  });

  socket.on("save profile", (d, cb) => {
    if (users[d.id]) {
      users[d.id].name = d.name;
      users[d.id].bio = d.bio;
      if (d.dp !== undefined) users[d.id].dp = d.dp;
      fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
      io.emit("users updated");
      cb({ ok: true, user: users[d.id] });
    }
  });

  socket.on("get room history", (room) => {
    const roomMsgs = history.filter(m => (m.room || "public") === room);
    socket.emit("load history", roomMsgs);
  });

  socket.on("mark seen", ({ room, viewerId }) => {
    let changed = false;
    history.forEach(m => {
      if ((m.room || "public") === room && m.userId !== viewerId && !m.seen) {
        m.seen = true;
        changed = true;
      }
    });
    if (changed) {
      fs.writeFileSync("messages.json", JSON.stringify(history));
      io.emit("messages seen", { room, viewerId });
    }
  });

  socket.on("chat message", (data) => {
    if (users[data.userId] && users[data.userId].dp) {
      data.dp = users[data.userId].dp;
    }
    data.room = data.room || "public";
    data.seen = false;
    history.push(data);
    if (history.length > 500) history.shift();
    fs.writeFileSync("messages.json", JSON.stringify(history));
    io.emit("chat message", data);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Server running on port " + PORT));
