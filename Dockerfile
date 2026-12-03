# Use Node.js 22 (required for node:sqlite)
FROM node:22-alpine

# Set working directory
WORKDIR /app

# Copy server files
COPY server/package*.json ./
RUN npm ci --omit=dev

# Copy server source and build
COPY server/ ./
RUN npm run build

# Expose port (Railway will set PORT env var)
EXPOSE 4000

# Start the server
CMD ["npm", "start"]
