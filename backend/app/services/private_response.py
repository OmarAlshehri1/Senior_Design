"""Prevent authenticated scoped snapshots surviving an identity/assignment change in HTTP caches."""
from fastapi import Response


def private_response(response: Response):
    response.headers['Cache-Control'] = 'no-store'
    response.headers['Vary'] = 'Authorization'
