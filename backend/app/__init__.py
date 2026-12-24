"""Settings come from the environment, or backend/.env in development. Loaded here, before any module of
the app reads one, so a limit set in .env can never be silently ignored by a command-line entry point."""
from dotenv import load_dotenv

load_dotenv()
