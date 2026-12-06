import os

TEST_TOKEN = "test-service-token-that-is-long-enough-123456"
# Set before the app module is imported (it builds the app at import time).
os.environ["AI_SERVICE_TOKEN"] = TEST_TOKEN
os.environ["NODE_ENV"] = "test"
