CREATE DATABASE IF NOT EXISTS semester_planner
  CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE semester_planner;

CREATE TABLE IF NOT EXISTS courses (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  code        VARCHAR(16)  NOT NULL UNIQUE,
  title       VARCHAR(200) NOT NULL,
  canvas_id   INT NULL,
  meets_days  JSON NOT NULL,               -- ["M","W"]; [] when async
  start_time  TIME NULL,
  end_time    TIME NULL,
  is_async    BOOLEAN NOT NULL DEFAULT FALSE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS breaks (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  start_date  DATE NOT NULL,
  end_date    DATE NOT NULL,
  label       VARCHAR(120) NOT NULL,
  CHECK (end_date >= start_date)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS commitments (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  date        DATE NOT NULL,
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  label       VARCHAR(200) NOT NULL,
  kind        VARCHAR(24)  NOT NULL,
  assumed     BOOLEAN NOT NULL DEFAULT FALSE,
  INDEX idx_commitments_date (date),
  CHECK (end_time > start_time)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS tasks (
  id              INT AUTO_INCREMENT PRIMARY KEY,
  external_id     VARCHAR(120) NOT NULL UNIQUE,
  course_code     VARCHAR(16)  NULL,
  title           VARCHAR(300) NOT NULL,
  points          DECIMAL(7,2) NOT NULL DEFAULT 0,
  due_date        DATE NULL,
  kind            VARCHAR(16)  NOT NULL,   -- graded | reading | projected
  estimated_hours DECIMAL(5,2) NULL,
  not_before      DATE NULL,
  no_prep         BOOLEAN NOT NULL DEFAULT FALSE,
  due_inferred    BOOLEAN NOT NULL DEFAULT FALSE,
  due_corrected   BOOLEAN NOT NULL DEFAULT FALSE,
  canvas_url      VARCHAR(300) NULL,
  INDEX idx_tasks_due (due_date),
  INDEX idx_tasks_course (course_code)
) ENGINE=InnoDB;

-- Deliberately NOT a column on tasks. `tasks` is truncated and reloaded on every
-- Canvas sync; this table is not. Joined on external_id at read time. Breaking
-- this apart is the single most destructive change anyone could make here.
CREATE TABLE IF NOT EXISTS task_state (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  task_external_id VARCHAR(120) NOT NULL UNIQUE,
  done             BOOLEAN NOT NULL DEFAULT FALSE,
  logged_hours     DECIMAL(5,2) NULL,
  hours_override   DECIMAL(5,2) NULL,
  due_override     DATE NULL,
  note             TEXT NULL,
  updated_at       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
                     ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS user_events (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  ext_id      VARCHAR(64) NOT NULL UNIQUE,
  title       VARCHAR(200) NOT NULL,
  date        DATE NOT NULL,
  start_time  TIME NOT NULL,
  end_time    TIME NOT NULL,
  kind        VARCHAR(24) NOT NULL DEFAULT 'personal',
  note        TEXT NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_user_events_date (date),
  CHECK (end_time > start_time)
) ENGINE=InnoDB;

GRANT SELECT, INSERT, UPDATE, DELETE ON semester_planner.* TO 'semester_app'@'localhost';
