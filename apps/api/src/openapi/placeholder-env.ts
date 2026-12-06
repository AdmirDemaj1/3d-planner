// Imported before the app module so ConfigModule validation passes during OpenAPI generation.
// These are placeholders, not secrets: generation never connects to the database or AI service.
process.env["DATABASE_URL"] ??= "postgresql://openapi:openapi@localhost:5432/openapi";
process.env["AI_SERVICE_URL"] ??= "http://localhost:8000";
process.env["AI_SERVICE_TOKEN"] ??= "openapi-generation-placeholder-token-000000";
