"""Bootstrap only the five server-private tables on a new PostgreSQL database."""
from pathlib import Path
from app.db import engine

if __name__=='__main__':
    with engine.connect().execution_options(isolation_level='AUTOCOMMIT') as conn:
        conn.exec_driver_sql((Path(__file__).resolve().parents[1]/'personal.sql').read_text(encoding='utf8'),
                             execution_options={'no_parameters':True})
