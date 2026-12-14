"""Coordinate partner searches, proposals and consent to create study groups.

The API calls lifecycle for the authenticated user's request and decisions.
The worker scans for repairs and calls the engine to propose partners.
The engine ranks compatible requests and commits a pending proposal,
two active participants, both proposal_pending requests and a match_proposed
notification for each user. Mutual acceptance stages the group and memberships
from the stored specification.

The services share row locking and bounded retry helpers. Each operation
owns its writes and commits. Views assemble responses from stored state.
Importing this package does not start the worker. Application lifespan
controls the optional task in each process.
"""
