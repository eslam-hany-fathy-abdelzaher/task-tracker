web: bash -c "flask --app wsgi db upgrade && exec gunicorn --bind 0.0.0.0:$PORT --workers 1 --threads 4 --timeout 60 wsgi:app"
