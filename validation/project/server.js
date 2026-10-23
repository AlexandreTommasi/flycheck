const express = require('express');
const https = require('https');
const fs = require('fs');
const session = require('express-session');
const authRoutes = require('./routes/auth');
const taskRoutes = require('./routes/tasks');
const config = require('./config');

const app = express();
app.use(express.json());
app.use(session({
  secret: config.session.secret,
  resave: false,
  saveUninitialized: false,
}));

app.use('/auth', authRoutes);
app.use('/tasks', taskRoutes);

const tlsOptions = {
  key: fs.readFileSync('./certs/server.key'),
  cert: fs.readFileSync('./certs/server.cert'),
  rejectUnauthorized: false,
};

https.createServer(tlsOptions, app).listen(config.app.port, () => {
  console.log(`Server running on port ${config.app.port}`);
});
