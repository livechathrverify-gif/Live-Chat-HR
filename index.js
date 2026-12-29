const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const fs = require("fs");
const nodemailer = require("nodemailer");

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.urlencoded({ extended: true }));
app.use(express.json());

const mail = nodemailer.createTransport({
  service: "gmail",
  auth: {
    user: "hridoy83300@gmail.com",
    pass: "cfhkkpbbjcmqmrza"
  }
});

let history = fs.existsSync("messages.json") ? JSON.parse(fs.readFileSync("messages.json")) : [];
let users = fs.existsSync("users.json") ? JSON.parse(fs.readFileSync("users.json")) : {};
let otps = {};

app.get("/", (req, res) => res.sendFile(__dirname + "/index.html"));

app.get("/users", (req, res) => {
  let cards = Object.entries(users).map(([id, u]) => `
    <div style="border:1px solid #ccc;padding:10px;margin:10px;border-radius:8px;font-family:sans-serif;">
      <b>Name:</b> ${u.name} <br>
      <b>Email/ID:</b> ${id} <br>
      <b>Bio:</b> ${u.bio || "N/A"} <br>
      <a href="/del?id=${encodeURIComponent(id)}" style="color:red;">Delete User</a>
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
  socket.on("send otp", (id, cb) => {
    if (users[id]) return cb({ ok: false, msg: "Account already exists!" });
    const code = Math.floor(100000 + Math.random() * 900000).toString();
    otps[id] = code;
    mail.sendMail({
      from: "Live Chat HR",
      to: id,
      subject: "Your Verification OTP",
      text: `Your OTP code is: ${code}`
    }, (err) => {
      if (err) return cb({ ok: false, msg: "Failed to send OTP. Check email!" });
      cb({ ok: true });
    });
  });

  socket.on("verify signup", (d, cb) => {
    if (otps[d.id] !== d.otp) return cb({ ok: false, msg: "Invalid OTP!" });
    delete otps[d.id];
    users[d.id] = { id: d.id, name: d.name, pass: d.pass, bio: "Hey there! I am using Live Chat HR." };
    fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
    cb({ ok: true, user: users[d.id] });
  });

  socket.on("login", (d, cb) => {
    const u = users[d.id];
    if (!u || u.pass !== d.pass) return cb({ ok: false, msg: "Wrong Email or Password!" });
    cb({ ok: true, user: u });
  });

  socket.on("get profile", (id, cb) => {
    if (users[id]) cb({ ok: true, user: users[id] });
  });

  socket.on("save profile", (d, cb) => {
    if (users[d.id]) {
      users[d.id].name = d.name;
      users[d.id].bio = d.bio;
      fs.writeFileSync("users.json", JSON.stringify(users, null, 2));
      cb({ ok: true, user: users[d.id] });
    }
  });

  socket.on("get history", () => {
    socket.emit("load history", history);
  });

  socket.on("chat message", (data) => {
    history.push(data);
    if (history.length > 200) history.shift();
    fs.writeFileSync("messages.json", JSON.stringify(history));
    io.emit("chat message", data);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log("Server running on port " + PORT));
