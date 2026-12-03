package com.back.infrastructure

import org.testcontainers.utility.DockerImageName

internal object PostgresTestcontainersImage {
    const val IMAGE_REF: String =
        "ghcr.io/aquilaxk/postgres-pgroonga:18-pgroonga-4.1.0@" +
            "sha256:0d467a752f23732820f34f97b431884b47f6e8fc8eab7e1414dc31f66a69036e"

    fun dockerImageName(): DockerImageName = DockerImageName.parse(IMAGE_REF).asCompatibleSubstituteFor("postgres")
}
