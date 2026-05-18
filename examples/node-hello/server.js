// eslint-disable-next-line unicorn/prefer-module
const http = require("node:http");

const port = process.env.PORT || 3000;

http
  .createServer((req, res) => {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(`hello from deployed app: ${req.url}\n`);
  })
  .listen(port, () => {
    console.log(`server listening on ${port}`);
  });
