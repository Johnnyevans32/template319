###############################
# Common defaults/definitions #
###############################

# Checks two given strings for equality.
eq = $(if $(or $(1),$(2)),$(and $(findstring $(1),$(2)),\
                                $(findstring $(2),$(1))),1)




###########
# Aliases #
###########

down: docker.down


up: docker.up




###################
# Docker commands #
###################

# Stop Docker Compose environment and remove all related containers.
#
# Usage:
#	make docker.down

docker.down:
	-docker compose down --rmi=local -v


# Run Docker Compose environment.
#
# Usage:
#	make docker.up [( [background=no]
#	                | background=yes [log=(no|yes)] )]

# The one-shot `migrate` service exits 0 after applying migrations, so the
# foreground mode stops the stack only when a container *fails*.
docker.up: docker.down
	docker compose up --build \
		$(if $(call eq,$(background),yes),-d --wait,--abort-on-container-failure)
ifeq ($(background),yes)
ifeq ($(log),yes)
	docker compose logs -f
endif
endif




#################
# Test commands #
#################

# Run unit tests.
#
# Usage:
#	make test

test:
	npm test


# Run end-to-end tests against a running stack (make up background=yes).
#
# Usage:
#	make test.e2e [url=http://localhost:3000/graphql]

test.e2e:
	E2E_URL=$(or $(url),http://localhost:3000/graphql) npm run test:e2e




##################
# .PHONY section #
##################

.PHONY: down up \
        docker.down docker.up \
        test test.e2e
