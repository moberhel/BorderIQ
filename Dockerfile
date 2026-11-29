FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /build
COPY backend/pom.xml .
COPY backend/src ./src
RUN mvn -B package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /build/target/borderiq.jar ./borderiq.jar
COPY frontend ./frontend

ENV PORT=8080 \
    BIND_ADDRESS=0.0.0.0 \
    STORE=postgres \
    DATABASE_URL=jdbc:postgresql://db:5432/borderiq \
    DB_USER=borderiq \
    FRONTEND_DIR=/app/frontend

EXPOSE 8080
USER 10001:10001
CMD ["java", "-jar", "/app/borderiq.jar"]
