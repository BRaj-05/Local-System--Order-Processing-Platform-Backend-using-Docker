FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
ENV HOST=0.0.0.0
ENV PORT=3001
CMD ["npm","start"]
