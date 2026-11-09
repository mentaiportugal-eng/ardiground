# Build context is the repository root (see docker-compose.yml).
FROM node:24-alpine AS build
WORKDIR /src
COPY frontend/angular-app/package.json frontend/angular-app/package-lock.json ./
RUN npm ci
COPY frontend/angular-app/ ./
RUN npx ng build

FROM nginx:1.27-alpine
COPY frontend/angular-app/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/dist/angular-app/browser /usr/share/nginx/html
