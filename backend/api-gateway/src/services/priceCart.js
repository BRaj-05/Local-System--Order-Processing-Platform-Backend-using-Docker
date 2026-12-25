const catalog = require('../config/catalog');

module.exports = function priceCart(body = {}) {
  const input = body.items === undefined ? [{ product: body.product, quantity: body.quantity }] : body.items;
  if (!Array.isArray(input) || input.length < 1 || input.length > 8) {
    throw Error('Choose between one and eight products');
  }
  const quantities = new Map();
  for (const item of input) {
    if (!item || typeof item.product !== 'string' || !Object.hasOwn(catalog, item.product) ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      throw Error('Choose catalog products with quantities from 1 to 10');
    }
    const quantity = (quantities.get(item.product) || 0) + item.quantity;
    if (quantity > 10) throw Error('Each product can have at most 10 units');
    quantities.set(item.product, quantity);
  }
  return Array.from(quantities, ([product, quantity]) => ({ product, quantity, unitAmount: catalog[product].unitAmount }));
};
