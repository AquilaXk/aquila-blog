DELETE FROM task WHERE task_type = 'cloud.file.object-delete';

DROP TABLE IF EXISTS cloud_external_playback_token;
DROP TABLE IF EXISTS cloud_video_upload_part;
DROP TABLE IF EXISTS cloud_video_upload_session;
DROP TABLE IF EXISTS cloud_file;

DROP SEQUENCE IF EXISTS cloud_external_playback_token_seq;
DROP SEQUENCE IF EXISTS cloud_video_upload_part_seq;
DROP SEQUENCE IF EXISTS cloud_video_upload_session_seq;
DROP SEQUENCE IF EXISTS cloud_file_seq;
