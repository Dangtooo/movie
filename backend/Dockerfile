FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
EXPOSE 8000
CMD ["sh", "-c", "if [ \"$PERSONAL_ONLY\" = true ]; then python -m scripts.init_personal; else alembic upgrade head; fi && exec uvicorn app.main:app --host 0.0.0.0 --port 8000"]
