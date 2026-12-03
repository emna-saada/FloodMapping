-- FloodMapping: PostgreSQL schema (reference only).
-- The app creates these tables itself on first start (db.create_all) and fills them from data/.
-- Generated from models.py.

CREATE TABLE layer_groups (
	id SERIAL NOT NULL, 
	name VARCHAR(120) NOT NULL, 
	position INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (name)
);

CREATE TABLE result_sets (
	key VARCHAR(40) NOT NULL, 
	data JSONB NOT NULL, 
	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (key)
);

CREATE TABLE simulations (
	id VARCHAR(60) NOT NULL, 
	title VARCHAR(160) NOT NULL, 
	folder VARCHAR(120) NOT NULL, 
	meta JSONB NOT NULL, 
	published BOOLEAN NOT NULL, 
	position INTEGER NOT NULL, 
	PRIMARY KEY (id)
);

CREATE TABLE users (
	id SERIAL NOT NULL, 
	username VARCHAR(40) NOT NULL, 
	email VARCHAR(254) NOT NULL, 
	password_hash VARCHAR(256) NOT NULL, 
	full_name VARCHAR(120), 
	organisation VARCHAR(120), 
	role VARCHAR(10) NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	last_login_at TIMESTAMP WITH TIME ZONE, 
	PRIMARY KEY (id)
);

CREATE UNIQUE INDEX ix_users_username ON users (username);

CREATE UNIQUE INDEX ix_users_email ON users (email);

CREATE TABLE activity_log (
	id SERIAL NOT NULL, 
	user_id INTEGER, 
	event VARCHAR(40) NOT NULL, 
	detail VARCHAR(200), 
	ip VARCHAR(64), 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE SET NULL
);

CREATE INDEX ix_activity_log_user_id ON activity_log (user_id);

CREATE INDEX ix_activity_log_event ON activity_log (event);

CREATE INDEX ix_activity_log_created_at ON activity_log (created_at);

CREATE TABLE layers (
	id VARCHAR(60) NOT NULL, 
	group_id INTEGER NOT NULL, 
	title VARCHAR(160) NOT NULL, 
	kind VARCHAR(10) NOT NULL, 
	geometry VARCHAR(10), 
	file VARCHAR(200), 
	meta_file VARCHAR(200), 
	description TEXT, 
	source VARCHAR(200), 
	config JSONB NOT NULL, 
	visible_default BOOLEAN NOT NULL, 
	three_d BOOLEAN NOT NULL, 
	published BOOLEAN NOT NULL, 
	position INTEGER NOT NULL, 
	feature_count INTEGER, 
	updated_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(group_id) REFERENCES layer_groups (id) ON DELETE CASCADE
);

CREATE TABLE user_notes (
	id SERIAL NOT NULL, 
	user_id INTEGER NOT NULL, 
	lat FLOAT, 
	lon FLOAT, 
	note VARCHAR(500) NOT NULL, 
	created_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES users (id) ON DELETE CASCADE
);

CREATE INDEX ix_user_notes_user_id ON user_notes (user_id);

CREATE TABLE layer_data (
	layer_id VARCHAR(60) NOT NULL, 
	geojson JSONB NOT NULL, 
	crs_source VARCHAR(20), 
	imported_at TIMESTAMP WITH TIME ZONE NOT NULL, 
	PRIMARY KEY (layer_id), 
	FOREIGN KEY(layer_id) REFERENCES layers (id) ON DELETE CASCADE
);
