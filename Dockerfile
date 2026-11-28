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
    STORE=postgres \
    DATABASE_URL=jdbc:postgresql://db:5432/borderiq \
    DB_USER=borderiq \
    DB_PASSWORD=borderiq \
    FRONTEND_DIR=/app/frontend

EXPOSE 8080
CMD ["java", "-jar", "/app/borderiq.jar"]
