// Expo Router 57 uses query-string 7, which calls require()'s result directly.
// Remove this adapter and its override when the router consumes the ESM export.
module.exports = require("uri-decoder-esm").default;
