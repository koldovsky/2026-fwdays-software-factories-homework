using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Factory.Module.Workflow.Persistence.Migrations
{
    /// <inheritdoc />
    internal partial class ParallelTasks : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "admitted",
                schema: "workflow",
                table: "agent_tasks",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            // Preserve slots for agents already running when upgrading a serial controller.
            migrationBuilder.Sql("""
                UPDATE workflow.agent_tasks SET admitted = true
                WHERE state = 'Active' AND stage NOT IN ('ToDo', 'Done')
                """);

            migrationBuilder.AddColumn<DateTimeOffset>(
                name: "merge_queued_at",
                schema: "workflow",
                table: "agent_tasks",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "quota",
                schema: "workflow",
                table: "agent_tasks",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "admitted",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "merge_queued_at",
                schema: "workflow",
                table: "agent_tasks");

            migrationBuilder.DropColumn(
                name: "quota",
                schema: "workflow",
                table: "agent_tasks");
        }
    }
}
